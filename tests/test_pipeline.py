import time

import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.services import ffmpeg


def wait(read):
    for _ in range(600):
        data = read()
        if data["status"] in ("done", "error"):
            return data
        time.sleep(0.2)
    raise TimeoutError


def create(api, video, mode):
    with video.open("rb") as handle:
        response = api.post("/api/jobs", files={"file": ("demo.mp4", handle)},
                            data={"options": f'{{"mode":"{mode}","language":"fr"}}'})
    assert response.status_code == 200, response.text
    job_id = response.json()["id"]
    return job_id, wait(lambda: api.get(f"/api/jobs/{job_id}").json())


def test_full_flow(fake, video):
    with TestClient(app) as api:
        job_id, job = create(api, video, "face_track")
        assert job["status"] == "done", job["error"]
        assert [c["viral_score"] for c in job["clips"]] == [91, 72]
        sent = next(body for _, path, body in fake.requests if "interactions" in path)
        assert sent["model"] == "gemini-3.5-transcribe" and sent["store"] is False
        assert sent["generation_config"]["transcription_config"]["mode"]["timestamp_granularities"] == ["word"]
        assert any(method == "DELETE" for method, *_ in fake.requests)
        rating = next(b for _, p, b in fake.requests if "gemini-3.8-flash" in p and "autonomy" in str(b))
        parts = [part for content in rating["contents"] for part in content["parts"]]
        assert sum("inlineData" in part for part in parts) == 2
        assert "8-flash" in job["analysis_note"] and "léger" not in job["analysis_note"]

        assert api.patch(f"/api/jobs/{job_id}/words", json={"edits": {"0": "Voilà"}}).status_code == 200
        assert "Voilà" in api.get(f"/api/jobs/{job_id}/clips/clip01/srt?start=0&end=10").text

        for mode, style, silences, quality, size in [
            ("face_track", "hormozi", True, "preview", (540, 960)),
            ("center_crop", "neon", False, "preview", (540, 960)),
            ("gaming_split", "karaoke", True, "hd", (1080, 1920)),
        ]:
            request = {"start_time": 1, "end_time": 22, "mode": mode, "style": style, "quality": quality,
                       "remove_silences": silences, "facecam": {"x": 0, "y": 0, "w": .3, "h": .35}}
            task = api.post(f"/api/jobs/{job_id}/clips/clip01/render", json=request).json()
            from app.jobs import store
            result = wait(lambda: dict(store.renders[task["id"]]))
            assert result["status"] == "done", result["error"]
            path = store.dir(job_id) / "renders" / result["file"]
            media = ffmpeg.probe(path)
            assert (media.width, media.height) == size and media.has_audio
            assert media.duration < 20 if silences else abs(media.duration - 21) < 0.3


def test_fallback_when_transcribe_model_fails(fake, video):
    fake.fail_transcribe = True
    with TestClient(app) as api:
        _, job = create(api, video, "gaming_split")
        assert job["status"] == "done", job["error"]
        assert job["approximate"] and job["options"]["facecam"]


def test_analysis_falls_back_to_lite_model_and_project_can_be_deleted(fake, video):
    fake.fail_models = ("gemini-3.8-flash",)
    with TestClient(app) as api:
        job_id, job = create(api, video, "center_crop")
        assert job["status"] == "done", job["error"]
        assert "léger" in job["analysis_note"]
        assert api.delete(f"/api/jobs/{job_id}").status_code == 200
        assert api.get(f"/api/jobs/{job_id}").status_code == 404


def test_errors_are_detailed_and_never_leak_the_key(fake, video, monkeypatch):
    from app.services import analyzer

    monkeypatch.setenv("GEMINI_API_KEY", "AIzaSyFAKEFAKEFAKEFAKEFAKE1234")

    def boom(*_, **__):
        raise OSError(28, "No space left on device AIzaSyFAKEFAKEFAKEFAKEFAKE1234")

    monkeypatch.setattr(analyzer, "analyze", boom)
    with TestClient(app) as api:
        _, job = create(api, video, "center_crop")
    error = job["error"]
    assert error["title"] == "Disque plein" and error["step"].startswith("Analyse")
    assert "Traceback" in error["detail"] and "FAKEFAKE" not in str(error)


@pytest.mark.parametrize("path", ["/api/jobs/nope", "/api/jobs/nope/events"])
def test_unknown_job(path):
    with TestClient(app) as api:
        assert api.get(path).status_code == 404


def test_rejects_foreign_origin_and_bad_url(fake):
    with TestClient(app) as api:
        assert api.post("/api/jobs", data={"url": "file:///etc/passwd"}).status_code == 422
        assert api.post("/api/jobs", data={"url": "https://x.test"},
                        headers={"origin": "https://evil.test"}).status_code == 403
