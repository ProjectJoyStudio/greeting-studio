"""Shared pieces of the marking worker: limits, errors, the public payload and the icon rule."""
import hashlib
import os
import subprocess
from pathlib import Path

ICONS = Path(__file__).resolve().parent.parent / "icons"


class MarkingError(Exception):
    """A refusal with a short code. Never carries file contents, paths or keys."""

    def __init__(self, code, status=422):
        super().__init__(code)
        self.code = code
        self.status = status


class Unavailable(MarkingError):
    """The worker lacks something this operation needs. Nothing was processed."""

    def __init__(self, code):
        super().__init__(code, 501)


def limit(name, default, maximum):
    value = int(os.environ.get(name, str(default)))
    if not 1 <= value <= maximum:
        raise ValueError("invalid_worker_limit")
    return value


DISCLOSURES = ("generated", "modified", "general")


def payload_bits(disclosure, count):
    """The public watermark payload: the same bits for every file with this disclosure.
    It says "Project Joy, AI-involved, <disclosure>" and nothing about a user, order or file."""
    if disclosure not in DISCLOSURES:
        raise MarkingError("unknown_disclosure", 400)
    digest = hashlib.sha256(b"project-joy/ai-marking/v1/" + disclosure.encode()).digest()
    while len(digest) * 8 < count:
        digest += hashlib.sha256(digest).digest()
    return [(digest[i // 8] >> (7 - i % 8)) & 1 for i in range(count)]


def match_payload(bits, minimum=0.95):
    """Which disclosure the read bits belong to, or None. `bits` is a list of 0/1."""
    for disclosure in DISCLOSURES:
        expected = payload_bits(disclosure, len(bits))
        same = sum(1 for a, b in zip(bits, expected) if a == b)
        if bits and same / len(bits) >= minimum:
            return disclosure
    return None


ICON_KINDS = ("ai", "ai-generated", "ai-modified")
ICON_CORNERS = ("bottom-right", "bottom-left", "top-right", "top-left")
DEFAULT_ICON = {"kind": "ai", "solid": False, "size": 7.0, "margin": 2.5, "corner": "bottom-right", "tone": "auto"}


def icon_style(params):
    """The icon appearance the website sends with a job (order 32): one of the official variants,
    inside fixed limits. Missing values mean the default icon; values outside the limits are refused,
    never guessed."""
    params = params or {}
    style = dict(DEFAULT_ICON)
    try:
        if "icon_kind" in params:
            style["kind"] = str(params["icon_kind"])
        if "icon_variant" in params:
            if params["icon_variant"] not in ("transparent", "solid"):
                raise ValueError
            style["solid"] = params["icon_variant"] == "solid"
        if "icon_size" in params:
            style["size"] = float(params["icon_size"])
        if "icon_margin" in params:
            style["margin"] = float(params["icon_margin"])
        if "icon_corner" in params:
            style["corner"] = str(params["icon_corner"])
        if "icon_tone" in params:
            style["tone"] = str(params["icon_tone"])
    except (TypeError, ValueError):
        raise MarkingError("icon_appearance_not_permitted", 400)
    if (style["kind"] not in ICON_KINDS or style["corner"] not in ICON_CORNERS or style["tone"] not in ("auto", "black", "white")
            or not 5 <= style["size"] <= 12 or not 1.5 <= style["margin"] <= 6):
        raise MarkingError("icon_appearance_not_permitted", 400)
    return style


def icon_file(style, tone):
    """The official icon picture for this variant and colour (made from the official outlines)."""
    path = ICONS / f"{style['kind']}-{tone}{'-solid' if style['solid'] else ''}.png"
    if not path.is_file():
        raise Unavailable("icon_variant_not_installed")
    return path


def icon_box(width, height, style=None, aspect=1.0):
    """Where the icon goes: x, y, width, height. Default (order 28): bottom-right, 7% of the shorter
    side (28..160 px, at most a third), 2.5% margin. `aspect` = width / height of the icon picture;
    a wide official icon is narrowed to fit the picture."""
    style = style or DEFAULT_ICON
    short = max(1, min(width, height))
    cap = 160 * style["size"] / 7
    size = max(1, round(min(max(short * style["size"] / 100, 28), cap, short / 3)))
    margin = round(max(short * style["margin"] / 100, min(6, short / 20)))
    room = max(1, width - 2 * margin)
    if size * aspect > room:
        size = max(1, int(room / aspect))
    icon_width = max(1, round(size * aspect))
    left, top = style["corner"].endswith("left"), style["corner"].startswith("top")
    x = min(margin, max(0, width - icon_width)) if left else max(0, width - margin - icon_width)
    y = min(margin, max(0, height - size)) if top else max(0, height - margin - size)
    return x, y, icon_width, size


def _linear(value):
    s = value / 255
    return s / 12.92 if s <= 0.04045 else ((s + 0.055) / 1.055) ** 2.4


def luminance(mean_rgb):
    return 0.2126 * _linear(mean_rgb[0]) + 0.7152 * _linear(mean_rgb[1]) + 0.0722 * _linear(mean_rgb[2])


def tone_for(luminances):
    """One colour for several backgrounds (the frames of a film): the one whose WORST contrast among
    them is higher, so the icon stays visible throughout and never changes colour. Black when
    nothing can be analysed: the black disc with white letters is readable on light and dark alike."""
    values = [v for v in luminances if v is not None]
    if not values:
        return "black"
    black = min((v + 0.05) / 0.05 for v in values)
    white = min(1.05 / (v + 0.05) for v in values)
    return "black" if black >= white else "white"


def icon_tone(mean_rgb):
    """Black or white, whichever contrasts more with the background under the icon."""
    return tone_for([luminance(mean_rgb)])


def run(command, timeout, stdin=None):
    """Runs ffmpeg/ffprobe without a shell. Output and command lines are never returned to callers."""
    try:
        return subprocess.run(command, check=True, capture_output=True, timeout=timeout, input=stdin).stdout
    except subprocess.TimeoutExpired:
        raise MarkingError("processing_timeout", 504)
    except subprocess.CalledProcessError:
        raise MarkingError("media_processing_failed")
