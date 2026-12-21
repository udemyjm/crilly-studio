"""Sous-titres dynamiques au format ASS (canevas 1080×1920) et export SRT."""
from __future__ import annotations

from ..models import Word

POSITIONS = {"top": 340, "middle": 960, "bottom": 1360}  # centre vertical, hors zones UI

# Couleurs ASS : &HAABBGGRR (AA = 00 opaque).
WHITE, BLACK = "&H00FFFFFF", "&H00000000"

STYLES = {
    #           police, taille, contour, ombre, BorderStyle, couleur contour, fond, majuscules, mots max
    "hormozi": ("Anton", 140, 10, 3, 1, BLACK, "&H80000000", True, 3),
    "neon":    ("Crilly Sans Heavy", 92, 4, 0, 1, "&H00FFF000", "&H00000000", True, 3),
    "minimal": ("Crilly Sans", 66, 14, 0, 4, "&H00000000", "&H70101010", False, 6),
    "karaoke": ("Crilly Sans Heavy", 90, 6, 2, 1, BLACK, "&H80000000", True, 4),
}
HIGHLIGHT_YELLOW = "&H00FFFF&"
NEON_MAGENTA, NEON_CYAN = "&HE619FF&", "&HFFF000&"
KARAOKE_BOX = "&HF6468B&"


def clip_words(words: list[Word], start: float, end: float) -> list[Word]:
    """Mots de l'extrait, horodatés à partir du début de celui-ci."""
    return [Word(word=w.word, start=round(max(0.0, w.start - start), 3), end=round(min(w.end, end) - start, 3))
            for w in words if w.word.strip() and start - 0.05 <= (w.start + w.end) / 2 <= end]


def group_words(words: list[Word], max_words: int, max_chars: int = 18) -> list[list[Word]]:
    groups: list[list[Word]] = []
    for w in words:
        group = groups[-1] if groups else None
        if (not group or len(group) >= max_words or w.start - group[-1].end > 0.6
                or group[-1].word.endswith((".", "?", "!", "…"))
                or sum(len(x.word) + 1 for x in group) + len(w.word) > max_chars * (2 if max_words > 4 else 1)):
            groups.append([w])
        else:
            group.append(w)
    return groups


def _time(seconds: float, separator: str = ".", digits: int = 2) -> str:
    unit = 10 ** digits
    total = round(max(0.0, seconds) * unit)
    s, fraction = divmod(total, unit)
    return f"{s // 3600:0{2 if digits == 3 else 1}d}:{s % 3600 // 60:02d}:{s % 60:02d}{separator}{fraction:0{digits}d}"


def _escape(text: str) -> str:
    return text.replace("\\", "/").replace("{", "(").replace("}", ")").replace("\n", " ")


def _text(word: str, upper: bool) -> str:
    text = _escape(word.strip())
    if upper:
        text = text.upper().rstrip(".,;:")
    return text


def _line(style: str, tokens: list[str], active: int) -> str:
    parts = []
    for i, token in enumerate(tokens):
        if i != active:
            parts.append(token)
        elif style == "hormozi":
            parts.append(f"{{\\c{HIGHLIGHT_YELLOW}\\fscx112\\fscy112}}{token}{{\\r}}")
        elif style == "neon":
            parts.append(f"{{\\3c{NEON_MAGENTA}}}{token}{{\\r}}")
        elif style == "karaoke":
            parts.append(f"{{\\3c{KARAOKE_BOX}\\bord18\\xbord20\\shad0}}{token}{{\\r}}")
        else:
            parts.append(token)
    return " ".join(parts)


def build_ass(words: list[Word], style: str, position: str) -> str:
    font, size, outline, shadow, border, outline_colour, back, upper, max_words = STYLES[style]
    header = f"""[Script Info]
ScriptType: v4.00+
PlayResX: 1080
PlayResY: 1920
WrapStyle: 0
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,{font},{size},{WHITE},{WHITE},{outline_colour},{back},0,0,0,0,100,100,{1 if style != "minimal" else 0},0,{border},{outline},{shadow},5,90,90,0,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
"""
    place = f"{{\\an5\\pos(540,{POSITIONS[position]})}}"
    groups = group_words(words, max_words)
    events = []

    def event(start: float, end: float, text: str, layer: int = 0) -> None:
        if end - start >= 0.01:
            events.append(f"Dialogue: {layer},{_time(start)},{_time(end)},Default,,0,0,0,,{text}")

    for g, group in enumerate(groups):
        group_end = group[-1].end + 0.2
        if g + 1 < len(groups):
            group_end = min(group_end, groups[g + 1][0].start)
        tokens = [_text(w.word, upper) for w in group]
        if style == "minimal":
            event(group[0].start, group_end, place + " ".join(tokens))
            continue
        for i, w in enumerate(group):
            start = group[0].start if i == 0 else w.start
            end = group[i + 1].start if i + 1 < len(group) else group_end
            if style == "neon":
                plain = " ".join(tokens)
                event(start, end, f"{place}{{\\1a&HFF&\\3c{NEON_CYAN}\\bord14\\blur14}}{plain}", 0)
                event(start, end, place + _line(style, tokens, i), 1)
            else:
                event(start, end, place + _line(style, tokens, i))
    return header + "\n".join(events) + "\n"


def build_srt(words: list[Word]) -> str:
    blocks = []
    groups = group_words(words, 8, 21)
    for i, group in enumerate(groups):
        end = group[-1].end + 0.1
        if i + 1 < len(groups):
            end = min(end, groups[i + 1][0].start)
        blocks.append(f"{i + 1}\n{_time(group[0].start, ',', 3)} --> {_time(end, ',', 3)}\n"
                      + " ".join(w.word for w in group) + "\n")
    return "\n".join(blocks)
