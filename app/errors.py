"""Transforme une exception en message détaillé : quoi, pourquoi, que faire, journal technique."""
from __future__ import annotations

import errno
import logging
import platform
import re
import shutil
import subprocess
import traceback
from importlib.metadata import PackageNotFoundError, version
from logging.handlers import RotatingFileHandler

from . import config

LOG_FILE = config.ROOT / "crilly.log"


def redact(text: str) -> str:
    """Retire la clé API de tout texte affiché ou enregistré."""
    if key := config.api_key():
        text = text.replace(key, "<clé API masquée>")
    return re.sub(r"(AIza[\w-]{20,}|AQ\.[\w-]{20,}|(?<=key=)[\w.-]+)", "<clé API masquée>", text)


class _Redacting(logging.Formatter):
    def format(self, record: logging.LogRecord) -> str:
        return redact(super().format(record))


def setup_logging() -> None:
    logger = logging.getLogger("crilly")
    if logger.handlers:
        return
    for handler in (logging.StreamHandler(),
                    RotatingFileHandler(LOG_FILE, maxBytes=1_000_000, backupCount=2, encoding="utf-8", delay=True)):
        handler.setFormatter(_Redacting("%(asctime)s %(levelname)s %(message)s"))
        logger.addHandler(handler)
    logger.setLevel(logging.INFO)


def _environment() -> str:
    parts = [f"Python {platform.python_version()}", f"{platform.system()} {platform.release()}"]
    for package in ("google-genai", "yt-dlp", "opencv-python-headless"):
        try:
            parts.append(f"{package} {version(package)}")
        except PackageNotFoundError:
            parts.append(f"{package} absent")
    try:
        first = subprocess.run(["ffmpeg", "-version"], capture_output=True, text=True, timeout=10).stdout
        parts.append(first.split(" Copyright")[0])
    except (OSError, subprocess.SubprocessError):
        parts.append("ffmpeg absent")
    parts.append("deno présent" if shutil.which("deno") else "deno absent")
    return " | ".join(parts)


def _classify(exc: BaseException, message: str) -> tuple[str, str]:
    """(titre, conseil)."""
    low = message.lower()
    name = type(exc).__name__
    code = getattr(exc, "code", None) or getattr(exc, "status_code", None)

    if name == "MissingKey":
        return "Clé API Gemini manquante", "Clique sur « Clé Gemini » en haut à droite, puis relance."
    if "api key not valid" in low or "api_key_invalid" in low or code == 401:
        return "Clé API Gemini refusée", "Vérifie la clé (ou recrées-en une sur aistudio.google.com/apikey)."
    if code == 429 or "resource_exhausted" in low:
        daily = "perday" in low.replace("_", "").replace(" ", "")
        return ("Quota Gemini dépassé" + (" (limite quotidienne)" if daily else ""),
                "Attends le renouvellement du quota (une minute, ou le lendemain pour la limite quotidienne) puis "
                "« Relancer » : la transcription déjà faite est conservée. Tes quotas sont visibles dans AI Studio.")
    if code == 403:
        return "Accès refusé par Gemini", "La clé n'a pas accès à ce modèle ou à ce pays/projet. Voir le détail."
    if code == 404 and "model" in low:
        return "Modèle Gemini introuvable", "Vérifie les variables CRILLY_*_MODEL dans .env (ou supprime-les)."
    if isinstance(code, int) and code >= 500 and "genai" in type(exc).__module__:
        return "Serveurs Gemini indisponibles", "Erreur côté Google. Réessaie dans quelques minutes."
    if name in ("ConnectError", "ConnectTimeout", "ReadTimeout", "WriteTimeout", "RemoteProtocolError"):
        return "Connexion à Gemini impossible", "Vérifie ta connexion internet, ton VPN ou ton pare-feu."
    if name == "DownloadError" or "yt_dlp" in type(exc).__module__:
        if "private" in low or "members-only" in low or "subscriber" in low:
            return "Vidéo privée ou réservée", "Télécharge-la toi-même si tu y as droit, puis importe le fichier."
        if "sign in" in low or "not a bot" in low:
            return "Le site demande une connexion", "Télécharge la vidéo toi-même puis importe le fichier."
        if "unsupported url" in low:
            return "Lien non pris en charge", "Vérifie que le lien pointe vers une vidéo précise."
        return ("Téléchargement impossible",
                "Mets yt-dlp à jour (pip install -U \"yt-dlp[default,curl-cffi]\") et vérifie que Deno est "
                "installé (nécessaire pour YouTube). Sinon importe le fichier directement.")
    if isinstance(exc, OSError) and exc.errno == errno.ENOSPC or "no space left" in low:
        return "Disque plein", "Libère de l'espace ou supprime d'anciens projets."
    if "no such filter: 'ass'" in low:
        return "FFmpeg sans moteur de sous-titres", "Installe une version de FFmpeg compilée avec libass."
    if "unknown encoder 'libx264'" in low:
        return "FFmpeg sans encodeur H.264", "Installe une version complète de FFmpeg (avec libx264)."
    if name == "FFmpegError" or "ffmpeg" in low and "introuvable" in low:
        return "Erreur FFmpeg", "Vérifie que FFmpeg est installé et que la vidéo source se lit normalement."
    if isinstance(exc, PermissionError):
        return "Accès au fichier refusé", "Ferme les programmes qui utilisent ce fichier (lecteur, antivirus)."
    if isinstance(exc, (RuntimeError, ValueError)) and name in ("RuntimeError", "ValueError"):
        return message.splitlines()[0][:200], "Voir le détail ci-dessous."
    return f"Erreur inattendue ({name})", "Envoie le détail technique ci-dessous pour qu'on la corrige."


def describe(exc: BaseException, step: str, extra: str = "") -> dict:
    message = str(exc) or type(exc).__name__
    title, hint = _classify(exc, message)
    trace = "".join(traceback.format_exception(type(exc), exc, exc.__traceback__))
    detail = f"Étape : {step}\n{_environment()}\n\n{type(exc).__name__} : {message}\n"
    if extra:
        detail += f"\n{extra}\n"
    detail += f"\n{trace}"
    return {"title": redact(title), "hint": hint, "step": step, "detail": redact(detail)[-8000:]}
