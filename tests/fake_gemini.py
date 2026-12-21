"""Faux serveur Gemini : permet de tester les vraies requêtes du SDK sans clé ni réseau."""
import json
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

SENTENCE = "Voici le secret que personne ne raconte sur le montage vidéo."
WORDS = [{"word": w, "start": round(1 + i * 0.5 + (i // 11) * 1.5, 2), "end": round(1.4 + i * 0.5 + (i // 11) * 1.5, 2)}
         for i, w in enumerate((SENTENCE + " ") .split() * 6)]
CLIPS = {"clips": [
    {"hook_title": f"Le secret du montage {n}", "viral_score": score, "viral_reason": "Accroche forte",
     "summary": "Un conseil de montage.", "description": "Le secret #montage", "start_time": a, "end_time": b}
    for n, score, a, b in [(1, 91, 1.0, 26.0), (2, 72, 19.0, 44.0)]]}


RATINGS = {"ratings": [
    {"candidate": n, "hook": score, "payoff": score, "autonomy": score, "energy": score, "start_time": a,
     "end_time": b, "hook_title": f"Le secret du montage {n}", "viral_reason": "Accroche forte",
     "summary": "Un conseil de montage.", "description": "Le secret #montage"}
    for n, score, a, b in [(1, 91, 1.0, 26.0), (2, 72, 23.0, 44.0)]]}


class Handler(BaseHTTPRequestHandler):
    requests: list = []
    fail_transcribe = False
    fail_models: tuple = ()

    def log_message(self, *args):
        pass

    def reply(self, body, headers=None, status=200):
        data = json.dumps(body).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        for key, value in (headers or {}).items():
            self.send_header(key, value)
        self.end_headers()
        self.wfile.write(data)

    def do_DELETE(self):
        self.requests.append(("DELETE", self.path, None))
        self.reply({})

    def do_POST(self):
        raw = self.rfile.read(int(self.headers.get("Content-Length") or 0))
        base = f"http://127.0.0.1:{self.server.server_port}"
        if "/put" in self.path:
            self.reply({"file": {"name": "files/abc", "uri": base + "/v1beta/files/abc", "mimeType": "audio/mpeg"}},
                       {"X-Goog-Upload-Status": "final"})
            return
        body = json.loads(raw or b"{}")
        self.requests.append(("POST", self.path, body))
        if "/upload/" in self.path:
            self.reply({}, {"X-Goog-Upload-URL": base + "/put", "X-Goog-Upload-Status": "active"})
        elif "interactions" in self.path:
            if self.fail_transcribe:
                self.reply({"error": {"code": 404, "message": "model not found"}}, status=404)
                return
            notes = [{"type": "word_info", "text": w["word"], "start_offset": f"{w['start']}s",
                      "end_offset": f"{w['end']}s"} for w in WORDS]
            self.reply({"id": "i1", "status": "completed", "steps": [{"type": "model_output", "content": [
                {"type": "text", "text": SENTENCE, "annotations": notes}]}]})
        else:
            schema = json.dumps(body.get("generationConfig", {}))
            if any(model in self.path for model in self.fail_models):
                self.reply({"error": {"code": 404, "message": "model not found"}}, status=404)
                return
            answer = RATINGS if "autonomy" in schema else CLIPS if "viral_score" in schema else {"words": WORDS}
            self.reply({"candidates": [{"content": {"role": "model", "parts": [{"text": json.dumps(answer)}]}}]})


def start():
    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server
