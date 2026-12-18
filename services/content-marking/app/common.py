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


def icon_box(width, height):
    """Order 28 rule: bottom-right, 7% of the shorter side (28..160 px, at most a third), 2.5% margin."""
    short = max(1, min(width, height))
    size = max(1, round(min(max(short * 0.07, 28), 160, short / 3)))
    margin = round(max(short * 0.025, min(6, short / 20)))
    return max(0, width - margin - size), max(0, height - margin - size), size


def _linear(value):
    s = value / 255
    return s / 12.92 if s <= 0.04045 else ((s + 0.055) / 1.055) ** 2.4


def icon_tone(mean_rgb):
    """Black or white, whichever contrasts more with the background under the icon."""
    luminance = 0.2126 * _linear(mean_rgb[0]) + 0.7152 * _linear(mean_rgb[1]) + 0.0722 * _linear(mean_rgb[2])
    return "black" if (luminance + 0.05) / 0.05 >= 1.05 / (luminance + 0.05) else "white"


def run(command, timeout, stdin=None):
    """Runs ffmpeg/ffprobe without a shell. Output and command lines are never returned to callers."""
    try:
        return subprocess.run(command, check=True, capture_output=True, timeout=timeout, input=stdin).stdout
    except subprocess.TimeoutExpired:
        raise MarkingError("processing_timeout", 504)
    except subprocess.CalledProcessError:
        raise MarkingError("media_processing_failed")
