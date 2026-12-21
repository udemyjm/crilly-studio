"""Démarre Crilly Studio : python run.py"""
import threading
import webbrowser

import uvicorn

from app import config
from app.services import ffmpeg

if __name__ == "__main__":
    if missing := ffmpeg.check_installed():
        print(f"ATTENTION : {', '.join(missing)} introuvable(s). Installez FFmpeg (voir README).")
    url = f"http://127.0.0.1:{config.PORT}"
    print(f"Crilly Studio : {url}")
    threading.Timer(1.5, webbrowser.open, [url]).start()
    uvicorn.run("app.main:app", host="127.0.0.1", port=config.PORT, log_level="warning")
