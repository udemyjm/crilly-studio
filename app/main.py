from __future__ import annotations

import asyncio
import json
import logging
import re
import subprocess
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import FileResponse, JSONResponse, PlainTextResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, ValidationError
from starlette.middleware.trustedhost import TrustedHostMiddleware

from . import config, errors
from .jobs import STEPS, store
from .models import JobOptions, RenderRequest
from .services import ffmpeg, ingestor, subtitler


@asynccontextmanager
async def lifespan(_: FastAPI):
    errors.setup_logging()
    store.load()
    yield


app = FastAPI(title="Crilly Studio", lifespan=lifespan)
# Serveur local : refuse les autres noms d'hôte (DNS rebinding).
app.add_middleware(TrustedHostMiddleware, allowed_hosts=["localhost", "127.0.0.1", "testserver"])


@app.middleware("http")
async def same_origin(request: Request, call_next):
    """Empêche un site tiers ouvert dans le navigateur de piloter l'API locale."""
    origin = request.headers.get("origin")
    if request.method not in ("GET", "HEAD") and origin and origin.split("//")[-1] != request.headers.get("host"):
        return JSONResponse({"detail": "Origine refusée."}, status_code=403)
    return await call_next(request)


@app.exception_handler(Exception)
async def unexpected(request: Request, exc: Exception):
    logging.getLogger("crilly").error("%s %s", request.method, request.url.path, exc_info=exc)
    return JSONResponse(status_code=500, content={"detail": errors.redact(
        f"Erreur serveur sur {request.method} {request.url.path} : {type(exc).__name__} : {exc}\n"
        f"Détail complet dans {errors.LOG_FILE}")})


def _job(job_id: str) -> dict:
    try:
        return store.get(job_id)
    except KeyError:
        raise HTTPException(404, "Projet introuvable.") from None


def _clip(job: dict, clip_id: str) -> dict:
    clip = next((c for c in job["clips"] if c["id"] == clip_id), None)
    if not clip:
        raise HTTPException(404, "Clip introuvable.")
    return clip


@app.get("/api/status")
def status():
    return {"has_key": bool(config.api_key()), "missing_tools": ffmpeg.check_installed(),
            "steps": [{"key": k, "label": v} for k, v in STEPS]}


class KeyBody(BaseModel):
    key: str


@app.post("/api/key")
def set_key(body: KeyBody):
    key = body.key.strip()
    if not re.fullmatch(r"[A-Za-z0-9_.\-]{20,200}", key):
        raise HTTPException(422, "Cette clé ne ressemble pas à une clé API Gemini.")
    config.save_api_key(key)
    return {"ok": True}


@app.get("/api/jobs")
def list_jobs():
    with store.lock:
        jobs = sorted(store.jobs.values(), key=lambda j: j["created"], reverse=True)
        return [{k: j[k] for k in ("id", "title", "status", "created")} | {"clips": len(j["clips"])} for j in jobs]


@app.post("/api/jobs")
def create_job(url: str = Form(""), file: UploadFile | None = File(None), options: str = Form("{}")):
    try:
        parsed = JobOptions.model_validate_json(options)
        if not file:
            url = ingestor.validate_url(url)
    except (ValidationError, ValueError) as exc:
        raise HTTPException(422, str(exc)) from None
    if not config.api_key():
        raise HTTPException(409, "Renseignez d'abord votre clé API Gemini.")
    if not file:
        job = store.create(parsed, url=url, title=url)
    else:
        name = Path(file.filename or "video.mp4")
        extension = name.suffix.lower()
        if extension not in config.VIDEO_EXTENSIONS:
            raise HTTPException(422, "Formats acceptés : .mp4, .mov, .mkv, .webm")
        job = store.create(parsed, title=name.stem)
        with (store.dir(job["id"]) / f"source{extension}").open("wb") as out:
            while chunk := file.file.read(1 << 20):
                out.write(chunk)
        store.save(job["id"], source=f"source{extension}")
    store.start(job["id"])
    return {"id": job["id"]}


@app.get("/api/jobs/{job_id}")
def get_job(job_id: str):
    _job(job_id)
    return store.snapshot(job_id)


@app.post("/api/jobs/{job_id}/retry")
def retry(job_id: str):
    if _job(job_id)["status"] != "error":
        raise HTTPException(409, "Seul un projet en échec peut être relancé.")
    store.start(job_id)
    return {"ok": True}


@app.delete("/api/jobs/{job_id}")
def delete_job(job_id: str):
    _job(job_id)
    if store.busy(job_id):
        raise HTTPException(409, "Traitement en cours : attendez sa fin avant de supprimer.")
    store.delete(job_id)
    return {"ok": True}


def _events(read):
    async def stream():
        previous, idle = None, 0
        while True:
            try:
                data = read()
            except KeyError:
                return
            payload = json.dumps(data, ensure_ascii=False)
            if payload != previous:
                previous, idle = payload, 0
                yield f"data: {payload}\n\n"
            if data["status"] in ("done", "error"):
                return
            idle += 1
            if idle % 30 == 0:
                yield ": ping\n\n"
            await asyncio.sleep(0.4)

    return StreamingResponse(stream(), media_type="text/event-stream", headers={"Cache-Control": "no-cache"})


@app.get("/api/jobs/{job_id}/events")
def job_events(job_id: str):
    _job(job_id)
    return _events(lambda: store.snapshot(job_id))


@app.get("/api/renders/{render_id}/events")
def render_events(render_id: str):
    if render_id not in store.renders:
        raise HTTPException(404, "Rendu introuvable.")
    return _events(lambda: dict(store.renders[render_id]))


@app.get("/api/jobs/{job_id}/frame")
def frame(job_id: str, t: float = 0):
    job = _job(job_id)
    if not job["source"]:
        raise HTTPException(404)
    result = subprocess.run(
        ["ffmpeg", "-v", "error", "-nostdin", "-ss", f"{max(t, 0):.3f}", "-i", str(store.dir(job_id) / job["source"]),
         "-frames:v", "1", "-vf", "scale='min(960,iw)':-2", "-f", "image2pipe", "-c:v", "mjpeg", "-"],
        capture_output=True)
    if not result.stdout:
        raise HTTPException(404, "Image introuvable.")
    return Response(result.stdout, media_type="image/jpeg")


@app.get("/api/jobs/{job_id}/words")
def words(job_id: str, start: float, end: float):
    _job(job_id)
    if not (store.dir(job_id) / "transcript.json").exists():
        raise HTTPException(409, "Transcription pas encore disponible.")
    return [{"i": i, "word": w.word, "start": w.start, "end": w.end}
            for i, w in enumerate(store.words(job_id))
            if start - 0.05 <= (w.start + w.end) / 2 <= end]


class Edits(BaseModel):
    edits: dict[int, str]


@app.patch("/api/jobs/{job_id}/words")
def edit_words(job_id: str, body: Edits):
    job = _job(job_id)
    count = len(store.words(job_id))
    if any(not 0 <= i < count or len(text) > 80 for i, text in body.edits.items()):
        raise HTTPException(422, "Correction invalide.")
    with store.lock:
        store.save(job_id, edits=job["edits"] | {str(i): t.strip() for i, t in body.edits.items()})
    return {"ok": True}


@app.post("/api/jobs/{job_id}/clips/{clip_id}/render")
def render_clip(job_id: str, clip_id: str, request: RenderRequest):
    job = _job(job_id)
    clip = _clip(job, clip_id)
    if request.end_time <= request.start_time:
        raise HTTPException(422, "La fin doit être après le début.")
    if request.mode == "gaming_split" and not request.facecam:
        raise HTTPException(422, "Sélectionnez la zone facecam.")
    if not (store.dir(job_id) / "transcript.json").exists():
        raise HTTPException(409, "Transcription pas encore disponible.")
    with store.lock:
        clip.update(start_time=request.start_time, end_time=request.end_time)
        options = job["options"]
        if request.facecam:
            options["facecam"] = request.facecam.model_dump()
        store.save(job_id)
    return store.render(job_id, clip_id, request)


@app.get("/api/jobs/{job_id}/files/{name}")
def rendered_file(job_id: str, name: str, download: bool = False):
    job = _job(job_id)
    if not re.fullmatch(r"clip\d{2}_(preview|hd)_[0-9a-f]{12}\.mp4", name):
        raise HTTPException(404)
    path = store.dir(job_id) / "renders" / name
    if not path.exists():
        raise HTTPException(404, "Rendu introuvable.")
    title = _clip(job, name.split("_")[0])["hook_title"]
    safe = re.sub(r"[^\w\- ]+", "", title).strip()[:60] or "clip"
    return FileResponse(path, media_type="video/mp4", filename=f"{safe}.mp4" if download else None)


@app.get("/api/jobs/{job_id}/clips/{clip_id}/srt")
def srt(job_id: str, clip_id: str, start: float, end: float):
    _clip(_job(job_id), clip_id)
    content = subtitler.build_srt(subtitler.clip_words(store.words(job_id), start, end))
    return PlainTextResponse(content, media_type="application/x-subrip",
                             headers={"Content-Disposition": f'attachment; filename="{clip_id}.srt"'})


app.mount("/fonts", StaticFiles(directory=config.FONTS_DIR), name="fonts")
app.mount("/", StaticFiles(directory=config.STATIC_DIR, html=True), name="static")
