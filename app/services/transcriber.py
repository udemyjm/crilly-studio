from __future__ import annotations

import json
import logging
from pathlib import Path
from typing import Callable

from pydantic import BaseModel

from .. import config
from ..models import Transcript, Word
from . import ffmpeg, gemini

log = logging.getLogger("crilly")


class _Words(BaseModel):
    words: list[Word]


def chunk_bounds(duration: float, size: float, silences: list[tuple[float, float]]) -> list[tuple[float, float]]:
    """Découpe l'audio en coupant de préférence au milieu d'un silence."""
    bounds, start = [], 0.0
    while duration - start > size:
        target = start + size
        candidates = [(a + b) / 2 for a, b in silences if target - 90 <= (a + b) / 2 <= target]
        cut = max(candidates) if candidates else target
        bounds.append((start, cut))
        start = cut
    bounds.append((start, duration))
    return bounds


def _seconds(offset: str | None) -> float | None:
    return None if offset is None else float(offset.rstrip("s"))


def parse_interaction(interaction) -> list[Word]:
    """Lit les annotations `word_info` d'une réponse de gemini-3.5-transcribe."""
    words = []
    for step in interaction.steps or []:
        for content in getattr(step, "content", None) or []:
            for note in getattr(content, "annotations", None) or []:
                if getattr(note, "type", None) != "word_info" or not note.text:
                    continue
                start, end = _seconds(note.start_offset), _seconds(note.end_offset)
                if start is None and end is None:
                    continue
                start = end if start is None else start
                words.append(Word(word=note.text.strip(), start=start, end=max(start, end or start)))
    return words


def _transcribe_native(client, uploaded, language: str) -> list[Word]:
    transcription: dict = {"mode": {"type": "verbatim", "timestamp_granularities": ["word"]}}
    if language != "auto":
        transcription["language_codes"] = [language]
    interaction = gemini.with_retry(lambda: client.interactions.create(
        model=config.TRANSCRIBE_MODEL,
        input=[{"type": "audio", "uri": uploaded.uri, "mime_type": uploaded.mime_type}],
        generation_config={"transcription_config": transcription},
        store=False,
    ))
    return parse_interaction(interaction)


def _transcribe_structured(client, uploaded, language: str) -> list[Word]:
    """Repli : modèle généraliste en JSON structuré (horodatages moins précis)."""
    from google.genai import types

    hint = "" if language == "auto" else f" La langue parlée est : {language}."
    prompt = ("Transcris cet audio mot à mot, sans traduire ni reformuler. Pour chaque mot, donne "
              "`word`, `start` et `end` en secondes depuis le début du fichier." + hint)
    response = gemini.with_retry(lambda: client.models.generate_content(
        model=config.LITE_MODEL,
        contents=[uploaded, prompt],
        config=types.GenerateContentConfig(response_mime_type="application/json", response_schema=_Words,
                                           max_output_tokens=65000),
    ))
    return _Words.model_validate_json(response.text).words


def _upload(client, path: Path):
    return gemini.with_retry(lambda: client.files.upload(file=str(path)))


def _transcribe_file(client, path: Path, language: str, native: bool) -> list[Word]:
    uploaded = _upload(client, path)
    try:
        return (_transcribe_native if native else _transcribe_structured)(client, uploaded, language)
    finally:
        try:
            client.files.delete(name=uploaded.name)
        except Exception as exc:  # le fichier expire de toute façon après 48 h
            log.warning("Suppression du fichier Gemini impossible : %s", exc)


def _split(audio: Path, start: float, end: float, target: Path) -> Path:
    ffmpeg.run(["-ss", f"{start:.3f}", "-t", f"{end - start:.3f}", "-i", str(audio), "-c", "copy", str(target)])
    return target


def _run(client, audio: Path, duration: float, language: str, native: bool,
         progress: Callable[[float], None]) -> list[Word]:
    size = config.CHUNK_SECONDS if native else config.FALLBACK_CHUNK_SECONDS
    silences = ffmpeg.detect_silences(audio) if duration > size else []
    bounds = chunk_bounds(duration, size, silences)
    words: list[Word] = []
    for i, (start, end) in enumerate(bounds):
        kind = "native" if native else "fallback"
        cache = audio.parent / f"chunk_{kind}_{i:03d}.json"
        if cache.exists():
            part = [Word(**w) for w in json.loads(cache.read_text("utf-8"))]
        else:
            path = audio if len(bounds) == 1 else _split(audio, start, end, audio.parent / f"chunk_{i:03d}.mp3")
            part = _transcribe_file(client, path, language, native)
            cache.write_text(json.dumps([w.model_dump() for w in part], ensure_ascii=False), "utf-8")
            if path != audio:
                path.unlink()
        words += [Word(word=w.word, start=round(w.start + start, 3),
                       end=round(min(w.end, end - start) + start, 3))
                  for w in part if w.word and w.start < end - start + 1]
        progress((i + 1) / len(bounds))
    return sorted(words, key=lambda w: w.start)


def transcribe(audio: Path, duration: float, language: str,
               progress: Callable[[float], None], client=None) -> Transcript:
    cache = audio.parent / "transcript.json"
    if cache.exists():
        return Transcript.model_validate_json(cache.read_text("utf-8"))
    client = client or gemini.client()
    approximate, warning = False, ""
    try:
        words = _run(client, audio, duration, language, True, progress)
        if not words:
            raise ValueError("aucun mot horodaté")
    except Exception as exc:
        # Une clé refusée ou un quota épuisé ne se règle pas en changeant de modèle.
        if (getattr(exc, "code", None) or getattr(exc, "status_code", None)) in (401, 403, 429):
            raise
        log.warning("Transcription %s indisponible (%s), repli sur %s",
                    config.TRANSCRIBE_MODEL, exc, config.LITE_MODEL)
        warning = f"{config.TRANSCRIBE_MODEL} a échoué : {type(exc).__name__} : {str(exc)[:300]}"
        words = _run(client, audio, duration, language, False, progress)
        approximate = True
    if not words:
        raise RuntimeError("Aucune parole détectée dans cette vidéo.")
    transcript = Transcript(words=words, approximate=approximate, warning=warning)
    cache.write_text(transcript.model_dump_json(), "utf-8")
    return transcript
