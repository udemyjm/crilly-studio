import numpy as np

from app.models import ViralClip, Word
from app.services import analyzer, reframer, renderer, subtitler, transcriber

WORDS = [Word(word=f"mot{i}" + ("." if i % 8 == 7 else ""), start=i * 0.5, end=i * 0.5 + 0.4) for i in range(300)]


def clip(start, end, score=50):
    return ViralClip(hook_title="h", viral_score=score, viral_reason="r", summary="s", description="d",
                     start_time=start, end_time=end)


def test_clip_durations_are_clamped_and_overlaps_removed():
    result = analyzer.select_clips([clip(10, 15, 90), clip(11, 40, 80), clip(60, 140, 70)], WORDS, 5)
    assert len(result) == 2
    assert all(20 <= c.end_time - c.start_time <= 65 for c in result)


def test_loud_moments_finds_the_shout(tmp_path):
    import subprocess

    path = tmp_path / "a.wav"
    subprocess.run(["ffmpeg", "-v", "error", "-f", "lavfi", "-i", "sine=f=300:d=60", "-af",
                    "volume='if(between(t,30,33),1,0.05)':eval=frame", str(path)], check=True)
    assert set(analyzer.loud_moments(path)) <= {29, 30, 31, 32, 33}
    assert 31 in analyzer.loud_moments(path)


def test_chunks_cut_on_silence():
    assert transcriber.chunk_bounds(2500, 1200, [(1180, 1182)]) == [(0, 1181), (1181, 2381), (2381, 2500)]


def test_silence_removal_never_cuts_words_and_remaps():
    words = [Word(word="a", start=0.5, end=1.0), Word(word="b", start=4.0, end=4.5)]
    segments = renderer.keep_segments([(0.9, 4.1)], words, 6.0)
    assert len(segments) == 2
    moved = renderer.remap_words(words, segments)
    assert moved[1].start < 2 and round(moved[1].end - moved[1].start, 2) == 0.5


def test_smoothing_ignores_jitter_and_cuts_on_scene_change():
    still = reframer.smooth([0.5, 0.51, 0.49, 0.505], 0.3)
    assert {x for x, _ in still} == {0.5}
    jumped = reframer.smooth([0.2, 0.2, 0.8, 0.8], 0.3)
    assert jumped[2] == (0.8, True)


def test_face_detector_loads_and_ignores_blank_image():
    assert reframer.FaceDetector().detect(np.zeros((540, 960, 3), np.uint8)) == []


def test_subtitles_highlight_and_srt():
    words = subtitler.clip_words(WORDS, 0, 3)
    for style in subtitler.STYLES:
        assert "Dialogue:" in subtitler.build_ass(words, style, "bottom")
    assert "\\fscx112" in subtitler.build_ass(words, "hormozi", "bottom")
    assert subtitler.build_srt(words).startswith("1\n00:00:00,000 --> ")
