"""État des projets (persisté dans temp/<id>/job.json) et file de travail CPU."""
from __future__ import annotations

import json
import logging
import shutil
import threading
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from . import config, errors
from .models import Clip, JobOptions, Rect, RenderRequest, Transcript, Word
from .services import analyzer, ffmpeg, ingestor, reframer, renderer, transcriber

log = logging.getLogger("crilly")
STEPS = [("download", "Téléchargement"), ("transcribe", "Transcription Gemini"),
         ("analyze", "Analyse virale (2 passes)"), ("faces", "Détection visage")]


def _write(path: Path, data: dict) -> None:
    temporary = path.with_suffix(".tmp")
    temporary.write_text(json.dumps(data, ensure_ascii=False), "utf-8")
    temporary.replace(path)


class JobStore:
    def __init__(self) -> None:
        self.lock = threading.RLock()
        self.jobs: dict[str, dict] = {}
        self.renders: dict[str, dict] = {}
        self.pipeline_pool = ThreadPoolExecutor(1, "pipeline")
        self.render_pool = ThreadPoolExecutor(1, "render")

    def load(self) -> None:
        config.TEMP_DIR.mkdir(parents=True, exist_ok=True)
        with self.lock:
            self.jobs.clear()
            self.renders.clear()
            for path in config.TEMP_DIR.glob("*/job.json"):
                job = json.loads(path.read_text("utf-8"))
                if job["status"] in ("queued", "running"):
                    job.update(status="error", error="Traitement interrompu (serveur arrêté). Relancez-le.")
                self.jobs[job["id"]] = job

    def dir(self, job_id: str) -> Path:
        return config.TEMP_DIR / job_id

    def get(self, job_id: str) -> dict:
        with self.lock:
            return self.jobs[job_id]

    def snapshot(self, job_id: str) -> dict:
        with self.lock:
            return json.loads(json.dumps(self.jobs[job_id]))

    def save(self, job_id: str, **changes) -> None:
        with self.lock:
            job = self.jobs[job_id]
            job.update(changes)
            _write(self.dir(job_id) / "job.json", job)

    def step(self, job_id: str, key: str, progress: float) -> None:
        with self.lock:
            job = self.jobs[job_id]
            job["step"] = key
            job["progress"][key] = round(progress, 3)

    def create(self, options: JobOptions, url: str | None = None, title: str = "Vidéo") -> dict:
        job_id = uuid.uuid4().hex[:12]
        self.dir(job_id).mkdir(parents=True)
        job = {"id": job_id, "title": title, "url": url, "source": None, "status": "queued", "error": None,
               "step": "download", "progress": {key: 0 for key, _ in STEPS}, "created": time.time(),
               "options": options.model_dump(), "media": None, "clips": [], "edits": {}, "approximate": False, "analysis_note": ""}
        with self.lock:
            self.jobs[job_id] = job
        self.save(job_id)
        return job

    def delete(self, job_id: str) -> None:
        with self.lock:
            self.jobs.pop(job_id)
        shutil.rmtree(self.dir(job_id), ignore_errors=True)

    def busy(self, job_id: str) -> bool:
        with self.lock:
            return self.jobs[job_id]["status"] in ("queued", "running") or any(
                r["job_id"] == job_id and r["status"] in ("queued", "running") for r in self.renders.values())

    # --- pipeline d'analyse -------------------------------------------------

    def start(self, job_id: str) -> None:
        self.save(job_id, status="queued", error=None)
        self.pipeline_pool.submit(self._pipeline, job_id)

    def _pipeline(self, job_id: str) -> None:
        try:
            self.save(job_id, status="running")
            job = self.get(job_id)
            folder, options = self.dir(job_id), JobOptions(**job["options"])
            missing = ffmpeg.check_installed()
            if missing:
                raise RuntimeError(f"{', '.join(missing)} introuvable : installez FFmpeg.")

            source = folder / job["source"] if job["source"] else None
            if not source or not source.exists():
                source, title = ingestor.download(job["url"], folder, lambda p: self.step(job_id, "download", p))
                self.save(job_id, source=source.name, title=title)
            media = ffmpeg.probe(source)
            if not media.has_audio:
                raise RuntimeError("La vidéo n'a pas de piste audio : rien à transcrire.")
            self.save(job_id, media=media.__dict__)
            self.step(job_id, "download", 1)

            audio = folder / "audio.mp3"
            if not (folder / "transcript.json").exists():
                self.step(job_id, "transcribe", 0.02)
                ingestor.extract_audio(source, audio, media.duration,
                                       lambda p: self.step(job_id, "transcribe", 0.02 + p * 0.08))
            transcript = transcriber.transcribe(
                audio, media.duration, options.language,
                lambda p: self.step(job_id, "transcribe", 0.1 + p * 0.9))
            self.step(job_id, "transcribe", 1)

            if not audio.exists():  # reprise d'un projet déjà transcrit
                ingestor.extract_audio(source, audio, media.duration, lambda _: None)
            self.step(job_id, "analyze", 0)
            result = analyzer.analyze(transcript, options.clip_count, audio, options.content,
                                      lambda p: self.step(job_id, "analyze", p))
            clips = result.clips
            self.save(job_id, clips=[c.model_dump() for c in clips], approximate=transcript.approximate,
                      analysis_note=errors.redact("\n".join(filter(None, [result.note, transcript.warning]))))
            self.step(job_id, "analyze", 1)

            self.step(job_id, "faces", 0)
            self._faces(job_id, source, media, options, clips)
            self.step(job_id, "faces", 1)
            self.save(job_id, status="done")
        except Exception as exc:
            log.exception("Projet %s en échec", job_id)
            if job_id in self.jobs:
                job = self.get(job_id)
                label = dict(STEPS).get(job["step"], job["step"])
                extra = f"Projet : {job_id}\nSource : {job['url'] or job['source']}\nVidéo : {job['media']}\n" \
                        f"Options : {job['options']}\n{getattr(exc, 'details', '')}"
                self.save(job_id, status="error", error=errors.describe(exc, label, extra))

    def _faces(self, job_id: str, source: Path, media, options: JobOptions, clips: list[Clip]) -> None:
        """Propose la facecam (gaming). Le suivi par extrait se fait au premier rendu."""
        self.step(job_id, "faces", 0.1)
        if options.mode == "gaming_split" and not options.facecam:
            rect = reframer.suggest_facecam(source, media.duration, media.width, media.height) \
                or Rect(x=0.02, y=0.02, w=0.25, h=0.28)
            options.facecam = rect
            self.save(job_id, options=options.model_dump())

    # --- transcription et rendus -------------------------------------------

    def words(self, job_id: str) -> list[Word]:
        """Transcription avec les corrections de l'utilisateur (indices stables)."""
        path = self.dir(job_id) / "transcript.json"
        words = Transcript.model_validate_json(path.read_text("utf-8")).words
        for index, text in self.get(job_id)["edits"].items():
            words[int(index)].word = text
        return words

    def render(self, job_id: str, clip_id: str, request: RenderRequest) -> dict:
        render_id = uuid.uuid4().hex[:12]
        task = {"id": render_id, "job_id": job_id, "clip_id": clip_id, "status": "queued", "stage": "En attente",
                "progress": 0, "error": None, "file": None, "quality": request.quality}
        with self.lock:
            self.renders[render_id] = task
        self.render_pool.submit(self._render, task, request)
        return task

    def _render(self, task: dict, request: RenderRequest) -> None:
        def progress(stage: str, value: float) -> None:
            task.update(stage=stage, progress=round(value, 3))

        try:
            task["status"] = "running"
            job_id = task["job_id"]
            folder = self.dir(job_id)
            name = f"{task['clip_id']}_{request.quality}_{task['id']}.mp4"
            renderer.render(folder / self.get(job_id)["source"], self.words(job_id), request,
                            folder / "renders" / name, folder / f"work_{task['id']}", progress)
            for old in (folder / "renders").glob(f"{task['clip_id']}_{request.quality}_*.mp4"):
                if old.name != name:
                    try:
                        old.unlink()
                    except OSError:  # fichier encore ouvert par le lecteur (Windows)
                        pass
            task.update(status="done", progress=1, stage="Terminé", file=name)
        except Exception as exc:
            log.exception("Rendu %s en échec", task["id"])
            task.update(status="error", error=errors.describe(
                exc, f"Rendu : {task['stage']}", f"Projet : {task['job_id']}\nRéglages : {request.model_dump()}"))


store = JobStore()
