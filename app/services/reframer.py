"""Détection et suivi de visage sur CPU pour le recadrage 9:16."""
from __future__ import annotations

import subprocess
from pathlib import Path
from typing import Callable, Iterator

import cv2
import numpy as np

from .. import config
from ..models import Rect

SAMPLE_FPS = 4
ANALYSIS_WIDTH = 960

Box = tuple[float, float, float, float, float]  # x, y, w, h normalisés, score


def sample_frames(video: Path, start: float, duration: float, width: int, height: int,
                  fps: float = SAMPLE_FPS) -> Iterator[np.ndarray]:
    w = min(ANALYSIS_WIDTH, width) // 2 * 2
    h = round(height * w / width / 2) * 2
    process = subprocess.Popen(
        ["ffmpeg", "-v", "error", "-nostdin", "-ss", f"{start:.3f}", "-t", f"{duration:.3f}", "-i", str(video),
         "-vf", f"fps={fps},scale={w}:{h}", "-pix_fmt", "rgb24", "-f", "rawvideo", "-"],
        stdout=subprocess.PIPE)
    assert process.stdout
    try:
        while len(data := process.stdout.read(w * h * 3)) == w * h * 3:
            yield np.frombuffer(data, np.uint8).reshape(h, w, 3)
    finally:
        process.kill()
        process.wait()


def _iou(a: Box, b: Box) -> float:
    x = max(0.0, min(a[0] + a[2], b[0] + b[2]) - max(a[0], b[0]))
    y = max(0.0, min(a[1] + a[3], b[1] + b[3]) - max(a[1], b[1]))
    return x * y / (a[2] * a[3] + b[2] * b[3] - x * y or 1)


def _anchors() -> np.ndarray:
    """Centres des 896 ancres de BlazeFace courte portée (grilles 16×16×2 puis 8×8×6)."""
    centres = []
    for grid, per_cell in ((16, 2), (8, 6)):
        for y in range(grid):
            for x in range(grid):
                centres += [((x + 0.5) / grid, (y + 0.5) / grid)] * per_cell
    return np.array(centres, np.float32)


class FaceDetector:
    """Modèle MediaPipe BlazeFace exécuté par OpenCV.

    Le paquet `mediapipe` envoie des statistiques d'usage à Google sans option pour
    les couper : on n'utilise que son modèle. Comme il rate les petits visages,
    on l'applique aussi à des tuiles carrées qui se chevauchent.
    """

    SIZE, THRESHOLD = 128, 0.6

    def __init__(self, fine: bool = False) -> None:
        self._net = cv2.dnn.readNetFromTFLite(np.frombuffer(config.FACE_MODEL.read_bytes(), np.uint8))
        self._anchors = _anchors()
        self._fine = fine

    def _run(self, image: np.ndarray) -> list[Box]:
        # Mise au carré par bandes noires pour ne pas déformer les visages.
        height, width = image.shape[:2]
        side = max(height, width)
        top, left = (side - height) // 2, (side - width) // 2
        square = cv2.copyMakeBorder(image, top, side - height - top, left, side - width - left,
                                    cv2.BORDER_CONSTANT)
        self._net.setInput(cv2.dnn.blobFromImage(square, 1 / 127.5, (self.SIZE, self.SIZE), (127.5,) * 3))
        regressors, scores = self._net.forward(["regressors", "classificators"])
        scores = 1 / (1 + np.exp(-np.clip(scores.reshape(-1), -60, 60)))
        keep = scores > self.THRESHOLD
        boxes = []
        for (dx, dy, w, h), (ax, ay), score in zip(regressors.reshape(-1, 16)[keep, :4] / self.SIZE,
                                                   self._anchors[keep], scores[keep]):
            boxes.append((float((ax + dx - w / 2) * side - left), float((ay + dy - h / 2) * side - top),
                          float(w * side), float(h * side), float(score)))
        return boxes

    def detect(self, frame: np.ndarray) -> list[Box]:
        height, width = frame.shape[:2]
        tiles = [(0, 0, width, height)]
        side = min(width, height)
        if width > side * 1.3:
            tiles += [(round(i * (width - side) / 2), 0, side, side) for i in range(3)]
            sizes = [(side * 3 // 5, 4, 2)]  # visages éloignés ou facecam dans un coin
            if self._fine:
                sizes.append((side * 2 // 5, 6, 3))
            for small, columns, rows in sizes:
                tiles += [(int(x), int(y), small, small)
                          for x in np.linspace(0, width - small, columns)
                          for y in np.linspace(0, height - small, rows)]
        found: list[Box] = []
        for x0, y0, w, h in tiles:
            for x, y, bw, bh, score in self._run(frame[y0:y0 + h, x0:x0 + w]):
                found.append(((x + x0) / width, (y + y0) / height, bw / width, bh / height, score))
        kept: list[Box] = []
        for box in sorted(found, key=lambda b: b[4], reverse=True):
            if all(_iou(box, other) < 0.3 for other in kept):
                kept.append(box)
        return kept


def choose_targets(detections: list[list[Box]]) -> list[float | None]:
    """Centre horizontal du visage suivi à chaque échantillon.

    On reste sur la même personne ; on ne change que si un visage nettement plus
    grand apparaît, ou si le sujet a disparu pendant une seconde.
    """
    targets: list[float | None] = []
    current: float | None = None
    missing = 0
    for faces in detections:
        if not faces:
            missing += 1
            targets.append(None)
            continue
        weight = lambda f: f[2] * f[3] * f[4]
        best = max(faces, key=weight)
        near = [f for f in faces if current is not None and abs(f[0] + f[2] / 2 - current) < 0.12]
        if near:
            same = max(near, key=weight)
            if weight(best) < weight(same) * 1.8:
                best = same
        elif current is not None and missing < SAMPLE_FPS:
            # Détection isolée loin du sujet : on attend confirmation.
            missing += 1
            targets.append(None)
            continue
        current, missing = best[0] + best[2] / 2, 0
        targets.append(current)
    return targets


def smooth(targets: list[float | None], crop_fraction: float) -> list[tuple[float, bool]]:
    """EMA avec zone morte. Renvoie (centre, coupure franche) par échantillon."""
    first = next((t for t in targets if t is not None), 0.5)
    camera, goal = first, first
    dead_zone = crop_fraction * 0.12
    jump = crop_fraction * 0.6
    path = []
    for i, target in enumerate(targets):
        cut = False
        if target is not None:
            if abs(target - camera) > jump:  # changement de plan : on coupe au lieu de balayer
                camera = goal = target
                cut = i > 0
            elif abs(target - goal) > dead_zone:
                goal = target
        camera += 0.3 * (goal - camera)
        path.append((camera, cut))
    return path


def crop_commands(path: list[tuple[float, bool]], src_w: int, crop_w: int, duration: float) -> tuple[str, int]:
    """Fichier `sendcmd` qui déplace le filtre crop à chaque image."""
    def pixels(center: float) -> int:
        return int(min(max(center * src_w - crop_w / 2, 0), src_w - crop_w))

    lines, previous = [], None
    for frame in range(int(duration * config.FPS) + 1):
        t = frame / config.FPS
        position = t * SAMPLE_FPS
        i = min(int(position), len(path) - 1)
        a, (b, cut) = path[i][0], path[min(i + 1, len(path) - 1)]
        x = pixels(a if cut else a + (b - a) * min(1.0, position - i))
        if x != previous:
            lines.append(f"{max(0.0, t - 0.001):.3f} crop@track x {x};")
            previous = x
    return "\n".join(lines) + "\n", pixels(path[0][0])


def track(video: Path, start: float, duration: float, width: int, height: int, crop_w: int,
          progress: Callable[[float], None] = lambda _: None) -> list[tuple[float, bool]]:
    total = max(1, int(duration * SAMPLE_FPS))
    detections = []
    detector = FaceDetector()
    for i, frame in enumerate(sample_frames(video, start, duration, width, height)):
        detections.append(detector.detect(frame))
        progress(min(1.0, i / total))
    return smooth(choose_targets(detections), crop_w / width) if detections else [(0.5, False)]


def suggest_facecam(video: Path, duration: float, width: int, height: int) -> Rect | None:
    """Propose la zone facecam à partir du visage le plus stable (hors du centre)."""
    boxes: list[Box] = []
    step = duration / 9
    detector = FaceDetector(fine=True)
    for i in range(1, 9):
        for frame in sample_frames(video, i * step, 0.5, width, height, fps=2):
            boxes += detector.detect(frame)[:2]
            break
    if not boxes:
        return None
    clusters: list[list[Box]] = []
    for box in boxes:
        for cluster in clusters:
            if _iou(box, cluster[0]) > 0.3:
                cluster.append(box)
                break
        else:
            clusters.append([box])
    x, y, w, h = np.median(np.array(max(clusters, key=len))[:, :4], axis=0)
    cam_h = min(1.0, h * 2.4)
    cam_w = min(1.0, cam_h * (1080 / 672) * height / width)
    left = min(max(x + w / 2 - cam_w / 2, 0), 1 - cam_w)
    top = min(max(y + h / 2 - cam_h / 2, 0), 1 - cam_h)
    return Rect(x=round(float(left), 4), y=round(float(top), 4), w=round(float(cam_w), 4), h=round(float(cam_h), 4))
