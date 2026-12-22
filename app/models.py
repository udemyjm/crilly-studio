from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field

ReframeMode = Literal["face_track", "gaming_split", "center_crop"]
CaptionStyle = Literal["hormozi", "neon", "minimal", "karaoke", "none"]
Position = Literal["top", "middle", "bottom"]


class Word(BaseModel):
    word: str
    start: float
    end: float


class Transcript(BaseModel):
    words: list[Word]
    approximate: bool = False
    warning: str = ""


class Rect(BaseModel):
    """Zone normalisée (0 à 1) dans la vidéo source."""

    x: float = Field(ge=0, le=1)
    y: float = Field(ge=0, le=1)
    w: float = Field(gt=0, le=1)
    h: float = Field(gt=0, le=1)


class ViralClip(BaseModel):
    """Schéma de sortie demandé à Gemini."""

    hook_title: str
    viral_score: int
    viral_reason: str
    summary: str
    description: str
    start_time: float
    end_time: float


class ViralClips(BaseModel):
    clips: list[ViralClip]


class Clip(ViralClip):
    id: str


class JobOptions(BaseModel):
    mode: ReframeMode = "face_track"
    clip_count: int = Field(5, ge=3, le=10)
    language: str = "auto"
    content: Literal["youtube", "gaming"] = "youtube"
    facecam: Rect | None = None


class RenderRequest(BaseModel):
    start_time: float = Field(ge=0)
    end_time: float = Field(gt=0)
    mode: ReframeMode = "face_track"
    facecam: Rect | None = None
    style: CaptionStyle = "hormozi"
    position: Position = "bottom"
    remove_silences: bool = False
    normalize_audio: bool = True
    quality: Literal["preview", "hd"] = "preview"
