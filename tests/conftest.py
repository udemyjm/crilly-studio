import shutil
import subprocess
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).parent))

import fake_gemini  # noqa: E402
from app import config  # noqa: E402
from app.services import gemini  # noqa: E402


@pytest.fixture
def fake(monkeypatch, tmp_path):
    from google import genai
    from google.genai import types

    server = fake_gemini.start()
    fake_gemini.Handler.requests.clear()
    fake_gemini.Handler.fail_transcribe = False
    fake_gemini.Handler.fail_models = ()
    url = f"http://127.0.0.1:{server.server_port}"
    monkeypatch.setattr(gemini, "client", lambda: genai.Client(
        api_key="test", http_options=types.HttpOptions(base_url=url)))
    monkeypatch.setenv("GEMINI_API_KEY", "test")
    monkeypatch.setattr(config, "TEMP_DIR", tmp_path / "temp")
    for proxy in ("HTTP_PROXY", "HTTPS_PROXY", "http_proxy", "https_proxy", "ALL_PROXY", "all_proxy"):
        monkeypatch.delenv(proxy, raising=False)
    yield fake_gemini.Handler
    server.shutdown()


@pytest.fixture(scope="session")
def video(tmp_path_factory) -> Path:
    """Vidéo 16:9 de 45 s : son par salves (2 s) entrecoupées de silences (1 s)."""
    if not shutil.which("ffmpeg"):
        pytest.skip("FFmpeg absent")
    path = tmp_path_factory.mktemp("media") / "source.mp4"
    subprocess.run(["ffmpeg", "-v", "error", "-f", "lavfi", "-i", "testsrc2=s=1280x720:r=25:d=45",
                    "-f", "lavfi", "-i", "sine=f=300:d=45", "-af", "volume='lt(mod(t,3),2)':eval=frame",
                    "-c:v", "libx264", "-preset", "ultrafast", "-c:a", "aac", "-shortest", str(path)], check=True)
    return path
