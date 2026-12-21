from __future__ import annotations

import json
import re
import shutil
import subprocess
from collections import deque
from dataclasses import dataclass
from pathlib import Path
from typing import Callable


class FFmpegError(RuntimeError):
    pass


def check_installed() -> list[str]:
    return [tool for tool in ("ffmpeg", "ffprobe") if not shutil.which(tool)]


def run(args: list[str], cwd: Path | None = None, duration: float = 0,
        progress: Callable[[float], None] | None = None) -> str:
    """Lance FFmpeg et renvoie son journal (stderr)."""
    cmd = ["ffmpeg", "-hide_banner", "-nostdin", "-y", "-progress", "pipe:1", "-nostats", *args]
    log: deque[str] = deque(maxlen=4000)
    try:
        process = subprocess.Popen(cmd, cwd=cwd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                                   text=True, encoding="utf-8", errors="replace")
    except FileNotFoundError as exc:
        raise FFmpegError("FFmpeg est introuvable : installez-le et ajoutez-le au PATH.") from exc
    assert process.stdout
    for line in process.stdout:
        key, _, value = line.strip().partition("=")
        if key == "out_time_us" and value.isdigit() and progress and duration > 0:
            progress(min(1.0, int(value) / 1e6 / duration))
        elif not re.fullmatch(r"[a-z0-9_]+", key) or not value:
            log.append(line)
    if process.wait() != 0:
        raise FFmpegError("FFmpeg a échoué :\n" + "".join(list(log)[-25:]))
    return "".join(log)


@dataclass
class Media:
    width: int
    height: int
    duration: float
    has_audio: bool


def probe(path: Path) -> Media:
    result = subprocess.run(
        ["ffprobe", "-v", "error", "-print_format", "json", "-show_format", "-show_streams", str(path)],
        capture_output=True, text=True, encoding="utf-8", errors="replace")
    if result.returncode != 0:
        raise FFmpegError("Fichier vidéo illisible.")
    data = json.loads(result.stdout)
    video = next((s for s in data["streams"] if s["codec_type"] == "video"
                  and not s.get("disposition", {}).get("attached_pic")), None)
    if not video:
        raise FFmpegError("Aucune piste vidéo dans ce fichier.")
    width, height = video["width"], video["height"]
    rotation = next((d.get("rotation", 0) for d in video.get("side_data_list", []) if "rotation" in d), 0)
    if abs(int(rotation)) % 180 == 90:  # FFmpeg applique la rotation au décodage
        width, height = height, width
    return Media(width, height, float(data["format"].get("duration") or 0),
                 any(s["codec_type"] == "audio" for s in data["streams"]))


def detect_silences(path: Path, start: float = 0, duration: float | None = None,
                    noise_db: int = -35, min_length: float = 0.35) -> list[tuple[float, float]]:
    """Intervalles silencieux, en secondes relatives à `start`."""
    args = ["-ss", f"{start:.3f}"]
    if duration:
        args += ["-t", f"{duration:.3f}"]
    args += ["-i", str(path), "-vn", "-af", f"silencedetect=noise={noise_db}dB:d={min_length}", "-f", "null", "-"]
    log = run(args)
    starts = [float(x) for x in re.findall(r"silence_start: (-?[\d.]+)", log)]
    ends = [float(x) for x in re.findall(r"silence_end: (-?[\d.]+)", log)]
    if len(ends) < len(starts):
        ends.append(duration or starts[-1])
    return [(max(0.0, a), b) for a, b in zip(starts, ends)]
