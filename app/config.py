from __future__ import annotations

import os
from pathlib import Path

from dotenv import load_dotenv

ROOT = Path(__file__).resolve().parent.parent
ENV_FILE = ROOT / ".env"
load_dotenv(ENV_FILE)

TEMP_DIR = Path(os.getenv("CRILLY_TEMP_DIR") or ROOT / "temp")
STATIC_DIR = ROOT / "static"
FONTS_DIR = ROOT / "fonts"
FACE_MODEL = ROOT / "models" / "face_detection_short_range.tflite"

TRANSCRIBE_MODEL = os.getenv("CRILLY_TRANSCRIBE_MODEL") or "gemini-3.5-transcribe"
ANALYZE_MODEL = os.getenv("CRILLY_ANALYZE_MODEL") or "gemini-3.8-flash"
# Secours de l'analyse et de la transcription : quota gratuit plus large.
LITE_MODEL = "gemini-3.5-flash-lite"
PORT = int(os.getenv("CRILLY_PORT") or 8000)

# gemini-3.5-transcribe accepte 30 min au plus avec les horodatages par mot.
CHUNK_SECONDS = 20 * 60
FALLBACK_CHUNK_SECONDS = 8 * 60
MIN_CLIP, MAX_CLIP = 20.0, 65.0
FPS = 30
VIDEO_EXTENSIONS = {".mp4", ".mov", ".mkv", ".webm"}


def api_key() -> str:
    return os.getenv("GEMINI_API_KEY") or os.getenv("GOOGLE_API_KEY") or ""


def save_api_key(key: str) -> None:
    lines = ENV_FILE.read_text("utf-8").splitlines() if ENV_FILE.exists() else []
    lines = [line for line in lines if not line.startswith("GEMINI_API_KEY=")]
    lines.append(f"GEMINI_API_KEY={key}")
    ENV_FILE.write_text("\n".join(lines) + "\n", "utf-8")
    os.environ["GEMINI_API_KEY"] = key
