"""Rendu final avec FFmpeg : recadrage, coupe des silences, sous-titres, audio."""
from __future__ import annotations

import json
import re
import shutil
from pathlib import Path
from typing import Callable

from .. import config
from ..models import RenderRequest, Word
from . import ffmpeg, reframer, subtitler

OUT_W, OUT_H = 1080, 1920
CAM_H = 672  # 35 % du haut pour la facecam en mode gaming
LOUDNORM = "loudnorm=I=-14:TP=-1.5:LRA=11"


def _even(value: float) -> int:
    return max(2, int(value) // 2 * 2)


def keep_segments(silences: list[tuple[float, float]], words: list[Word], duration: float,
                  padding: float = 0.12) -> list[tuple[float, float]]:
    """Passages à conserver. On ne coupe que ce qui est silencieux ET sans mot."""
    cuts = []
    for a, b in silences:
        a, b = a + padding, b - padding
        pieces = [(a, b)]
        for w in words:
            pieces = [p for x, y in pieces
                      for p in ((x, min(y, w.start - 0.05)), (max(x, w.end + 0.05), y)) if p[1] - p[0] > 0]
        cuts += [p for p in pieces if p[1] - p[0] >= 0.2]
    # Limite la taille de la commande FFmpeg (32 ko sous Windows) : on garde les plus longues coupes.
    cuts = sorted(cuts, key=lambda c: c[1] - c[0], reverse=True)[:80]
    kept, cursor = [], 0.0
    for a, b in sorted(cuts):
        # Coupes alignées sur la grille d'images pour garder l'audio synchrone.
        a, b = round(a * config.FPS) / config.FPS, round(b * config.FPS) / config.FPS
        if a - cursor > 0.04:
            kept.append((cursor, a))
        cursor = max(cursor, b)
    if duration - cursor > 0.04:
        kept.append((cursor, duration))
    return kept or [(0.0, duration)]


def remap_words(words: list[Word], segments: list[tuple[float, float]]) -> list[Word]:
    def move(t: float) -> float:
        elapsed = 0.0
        for a, b in segments:
            if t <= b:
                return round(elapsed + max(0.0, t - a), 3)
            elapsed += b - a
        return round(elapsed, 3)

    return [Word(word=w.word, start=move(w.start), end=move(w.end)) for w in words]


def video_filters(request: RenderRequest, media: ffmpeg.Media, work: Path, video: Path,
                  duration: float, progress: Callable[[float], None]) -> str:
    """Graphe qui transforme [0:v] en une image 9:16 nommée [framed]."""
    src_w, src_h = media.width, media.height
    base = f"[0:v]fps={config.FPS},setpts=PTS-STARTPTS"
    ratio = OUT_W / OUT_H

    if request.mode == "gaming_split":
        cam = request.facecam
        if not cam:
            raise ValueError("Sélectionnez d'abord la zone facecam.")
        cw, ch = _even(cam.w * src_w), _even(cam.h * src_h)
        cx, cy = int(min(cam.x * src_w, src_w - cw)), int(min(cam.y * src_h, src_h - ch))
        game_h = OUT_H - CAM_H
        return (f"{base},split[a][b];"
                f"[a]crop={cw}:{ch}:{max(cx, 0)}:{max(cy, 0)},"
                f"scale={OUT_W}:{CAM_H}:force_original_aspect_ratio=increase,crop={OUT_W}:{CAM_H}[cam];"
                f"[b]scale={OUT_W}:{game_h}:force_original_aspect_ratio=increase,crop={OUT_W}:{game_h}[game];"
                f"[cam][game]vstack,setsar=1[framed]")

    if src_w / src_h <= ratio:  # source déjà verticale
        return (f"{base},scale={OUT_W}:{OUT_H}:force_original_aspect_ratio=increase,"
                f"crop={OUT_W}:{OUT_H},setsar=1[framed]")

    crop_w = _even(src_h * ratio)
    prefix, x = "", (src_w - crop_w) // 2
    if request.mode == "face_track":
        path = reframer.track(video, request.start_time, duration, src_w, src_h, crop_w, progress)
        commands, x = reframer.crop_commands(path, src_w, crop_w, duration)
        (work / "crop.cmd").write_text(commands, "utf-8")
        prefix = "sendcmd=f=crop.cmd,"
    name = "crop@track" if prefix else "crop"
    return f"{base},{prefix}{name}={crop_w}:{src_h}:{x}:0,scale={OUT_W}:{OUT_H},setsar=1[framed]"


def _loudness_filter(video: Path, start: float, duration: float) -> str:
    """Normalisation en deux passes pour viser réellement -14 LUFS."""
    log = ffmpeg.run(["-ss", f"{start:.3f}", "-t", f"{duration:.3f}", "-i", str(video), "-vn",
                      "-af", LOUDNORM + ":print_format=json", "-f", "null", "-"])
    match = re.search(r"\{[^{}]*\"input_i\"[^{}]*\}", log)
    if not match:
        return LOUDNORM
    m = json.loads(match.group())
    if "inf" in m["input_i"] or "inf" in m["input_tp"]:  # piste muette
        return "anull"
    return (f"{LOUDNORM}:measured_I={m['input_i']}:measured_TP={m['input_tp']}:measured_LRA={m['input_lra']}"
            f":measured_thresh={m['input_thresh']}:offset={m['target_offset']}:linear=true")


def render(video: Path, words: list[Word], request: RenderRequest, output: Path, work: Path,
           progress: Callable[[str, float], None] = lambda *_: None) -> None:
    """`words` : mots de la vidéo entière (corrections appliquées)."""
    media = ffmpeg.probe(video)
    start = request.start_time
    end = min(request.end_time, media.duration or request.end_time)
    duration = end - start
    if duration < 1:
        raise ValueError("L'extrait doit durer au moins une seconde.")
    if duration > 180:
        raise ValueError("L'extrait ne peut pas dépasser 3 minutes.")
    hd = request.quality == "hd"
    shutil.rmtree(work, ignore_errors=True)
    work.mkdir(parents=True)
    (work / "fonts").mkdir()
    for font in config.FONTS_DIR.glob("*.ttf"):
        shutil.copy(font, work / "fonts")
    video = video.resolve()

    graph = video_filters(request, media, work, video, duration,
                          lambda p: progress("Détection du visage", p))
    relative = subtitler.clip_words(words, start, end)

    segments = [(0.0, duration)]
    if request.remove_silences and media.has_audio:
        progress("Analyse des silences", 0)
        segments = keep_segments(ffmpeg.detect_silences(video, start, duration), relative, duration)

    audio = ""
    if media.has_audio:
        audio = "[0:a]aresample=48000,asetpts=PTS-STARTPTS[sound]"
    video_out, audio_out = "[framed]", "[sound]"
    if len(segments) > 1:
        n = len(segments)
        parts = [f"[framed]split={n}" + "".join(f"[v{i}]" for i in range(n))]
        parts += [f"[v{i}]trim={a:.4f}:{b:.4f},setpts=PTS-STARTPTS[vt{i}]" for i, (a, b) in enumerate(segments)]
        parts += [f"[sound]asplit={n}" + "".join(f"[s{i}]" for i in range(n))]
        parts += [f"[s{i}]atrim={a:.4f}:{b:.4f},asetpts=PTS-STARTPTS[st{i}]" for i, (a, b) in enumerate(segments)]
        parts.append("".join(f"[vt{i}][st{i}]" for i in range(n)) + f"concat=n={n}:v=1:a=1[joined][jsound]")
        audio += ";" + ";".join(parts)
        video_out, audio_out = "[joined]", "[jsound]"
        relative = remap_words(relative, segments)
    length = sum(b - a for a, b in segments)

    finish = []
    if request.style != "none" and relative:
        (work / "subs.ass").write_text(subtitler.build_ass(relative, request.style, request.position), "utf-8")
        finish.append("ass=subs.ass:fontsdir=fonts")
    if not hd:
        finish.append("scale=540:960")
    finish.append("format=yuv420p")
    graph += (";" + audio if audio else "") + f";{video_out}{','.join(finish)}[vout]"

    if media.has_audio:
        chain = "anull"
        if request.normalize_audio:
            progress("Normalisation audio", 0)
            chain = _loudness_filter(video, start, duration) if hd else LOUDNORM
        graph += f";{audio_out}{chain},aresample=48000[aout]"

    args = ["-ss", f"{start:.3f}", "-t", f"{duration:.3f}", "-i", str(video),
            "-filter_complex", graph, "-map", "[vout]"]
    if media.has_audio:
        args += ["-map", "[aout]", "-c:a", "aac", "-b:a", "192k" if hd else "96k"]
    args += ["-c:v", "libx264", "-preset", "medium" if hd else "ultrafast", "-crf", "20" if hd else "30",
             "-movflags", "+faststart", "-t", f"{length:.3f}", "out.mp4"]
    ffmpeg.run(args, cwd=work, duration=length, progress=lambda p: progress("Encodage", p))
    output.parent.mkdir(parents=True, exist_ok=True)
    (work / "out.mp4").replace(output)
    shutil.rmtree(work, ignore_errors=True)
