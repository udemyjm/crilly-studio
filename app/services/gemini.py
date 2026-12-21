from __future__ import annotations

import time
from typing import Callable, TypeVar

from .. import config

T = TypeVar("T")


class MissingKey(RuntimeError):
    pass


def client():
    from google import genai
    from google.genai import types

    if not config.api_key():
        raise MissingKey("Clé API Gemini manquante : renseignez-la dans l'interface ou dans le fichier .env.")
    return genai.Client(api_key=config.api_key(), http_options=types.HttpOptions(timeout=600_000))


def with_retry(call: Callable[[], T], attempts: int = 5) -> T:
    """Réessaie les erreurs passagères (quota par minute, surcharge)."""
    for attempt in range(attempts):
        try:
            return call()
        except Exception as exc:
            code = getattr(exc, "code", None) or getattr(exc, "status_code", None)
            if code not in (429, 500, 502, 503, 504) or attempt == attempts - 1:
                raise
            time.sleep(min(60, 8 * 2 ** attempt))
    raise AssertionError("inaccessible")
