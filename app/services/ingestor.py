from __future__ import annotations

from pathlib import Path
from typing import Callable
from urllib.parse import urlparse

from . import ffmpeg


def validate_url(url: str) -> str:
    url = url.strip()
    parsed = urlparse(url)
    if parsed.scheme not in ("http", "https") or not parsed.netloc:
        raise ValueError("URL invalide : elle doit commencer par http:// ou https://")
    return url


def download(url: str, job_dir: Path, progress: Callable[[float], None]) -> tuple[Path, str]:
    """Télécharge la vidéo (1080p max) avec yt-dlp. Renvoie (fichier, titre)."""
    import yt_dlp

    def hook(d: dict) -> None:
        total = d.get("total_bytes") or d.get("total_bytes_estimate")
        if d.get("status") == "downloading" and total:
            progress(min(1.0, d.get("downloaded_bytes", 0) / total))

    messages: list[str] = []

    class Capture:
        def debug(self, _):
            pass

        def warning(self, message):
            messages.append(message)

        error = warning

    options = {
        "logger": Capture(),
        "format": "bv*[height<=1080]+ba/b[height<=1080]/b",
        "format_sort": ["res:1080", "vcodec:h264", "acodec:aac"],
        "outtmpl": str(job_dir / "source.%(ext)s"),
        "merge_output_format": "mp4",
        "noplaylist": True,
        "progress_hooks": [hook],
        "quiet": True,
        "no_warnings": True,
    }
    try:
        with yt_dlp.YoutubeDL(options) as ydl:
            info = ydl.extract_info(url, download=True)
    except Exception as exc:
        exc.details = "Messages de yt-dlp :\n" + "\n".join(messages[-15:])
        raise
    files = [p for p in job_dir.glob("source.*") if p.suffix.lower() in (".mp4", ".mkv", ".webm", ".mov")]
    if not files:
        raise RuntimeError("Le téléchargement n'a produit aucun fichier vidéo (live en cours ?).")
    return max(files, key=lambda p: p.stat().st_size), info.get("title") or "Vidéo"


def extract_audio(video: Path, audio: Path, duration: float, progress: Callable[[float], None]) -> None:
    """MP3 mono 16 kHz, suffisant pour la transcription."""
    ffmpeg.run(["-i", str(video), "-vn", "-ac", "1", "-ar", "16000", "-b:a", "48k", str(audio)],
               duration=duration, progress=progress)
