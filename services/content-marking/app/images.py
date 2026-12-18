"""Pictures: the visible EU icon and the TrustMark invisible watermark (JPEG, PNG, WebP)."""
import io

import numpy as np
from PIL import Image, ImageOps

from .common import MarkingError, icon_box, icon_file, icon_style, icon_tone, limit, match_payload, payload_bits

FORMATS = {"jpeg": "JPEG", "png": "PNG", "webp": "WEBP"}
_trustmark = None


def _open(data, fmt):
    if fmt not in FORMATS:
        raise MarkingError("picture_format_not_supported")
    Image.MAX_IMAGE_PIXELS = limit("MARKING_IMAGE_MAX_PIXELS", 64_000_000, 150_000_000)
    try:
        image = Image.open(io.BytesIO(data))
        image.load()
    except Exception:
        raise MarkingError("picture_unreadable")
    if image.format != FORMATS[fmt] or getattr(image, "n_frames", 1) != 1:
        raise MarkingError("picture_format_not_supported")
    return image


def _save(image, source, fmt, data):
    """Writes in the source format, keeping the colour profile, metadata and quality settings."""
    out = io.BytesIO()
    extra = {}
    if source.info.get("icc_profile"):
        extra["icc_profile"] = source.info["icc_profile"]
    exif = image.getexif() if hasattr(image, "getexif") else None
    if exif:
        extra["exif"] = exif.tobytes()
    if fmt == "jpeg":
        image = image.convert("RGB") if image.mode not in ("RGB", "L", "CMYK") else image
        image.save(out, "JPEG", quality=95, subsampling=0, optimize=True, **extra)
    elif fmt == "png":
        image.save(out, "PNG", optimize=True, **extra)
    else:
        lossless = b"VP8L" in data[:64]
        image.save(out, "WEBP", lossless=lossless, quality=95, method=6, **extra)
    return out.getvalue()


def _draw_icon(rgba, style):
    """Draws the official icon into an upright RGBA picture. Returns the picture, its box and tone."""
    with Image.open(icon_file(style, "black")) as shape:
        aspect = shape.size[0] / shape.size[1]
    x, y, width, height = icon_box(*rgba.size, style, aspect)
    if style["tone"] == "auto":
        region = np.asarray(rgba.crop((x, y, x + width, y + height)).convert("RGBA"), dtype=np.float64)
        alpha = region[..., 3:4] / 255
        weight = alpha.sum()
        mean = (region[..., :3] * alpha).sum(axis=(0, 1)) / weight if weight > 0 else np.zeros(3)
        tone = icon_tone(mean) if weight > 0 else "black"
    else:
        tone = style["tone"]
    icon = Image.open(icon_file(style, tone)).convert("RGBA").resize((width, height), Image.LANCZOS)
    marked = rgba.copy()
    marked.alpha_composite(icon, (x, y))
    return marked, (x, y, width, height), tone


def icon_image(data, fmt, params=None):
    style = icon_style(params)
    source = _open(data, fmt)
    # Upright pixels: the icon lands in the corner the viewer sees. The orientation tag is dropped
    # by exif_transpose because the pixels are now stored upright.
    upright = ImageOps.exif_transpose(source)
    has_alpha = upright.mode in ("RGBA", "LA", "PA") or "transparency" in upright.info
    marked, box, tone = _draw_icon(upright.convert("RGBA"), style)
    result = marked if has_alpha and fmt != "jpeg" else marked.convert("RGB")
    result.info.update({k: v for k, v in upright.info.items() if k in ("dpi",)})
    out = _save(_with_exif(result, upright), source, fmt, data)

    # Verification on the encoded result: the box shows the icon, the rest is still the picture.
    check = ImageOps.exif_transpose(_open(out, fmt)).convert("RGBA")
    if check.size != upright.size:
        raise MarkingError("icon_not_verified")
    got = np.asarray(check, dtype=np.float64)[..., :3]
    want = np.asarray(marked, dtype=np.float64)[..., :3]
    orig = np.asarray(upright.convert("RGBA"), dtype=np.float64)[..., :3]
    x, y, width, height = box
    inside = np.zeros(got.shape[:2], dtype=bool)
    inside[y:y + height, x:x + width] = True
    lossy = fmt == "jpeg" or (fmt == "webp" and b"VP8L" not in data[:64])
    to_expected = np.abs(got - want)[inside].mean()
    to_original = np.abs(got - orig)[inside].mean()
    drift = np.abs(got - orig)[~inside].mean() if (~inside).any() else 0.0
    if not (to_expected <= (10 if lossy else 1) and to_expected < to_original and drift <= (6 if lossy else 0.01)):
        raise MarkingError("icon_not_verified")
    return out, {"verified": True, "tone": tone, "box": list(box), "icon": style["kind"]}


def _with_exif(result, upright):
    exif = upright.getexif()
    if exif:
        result.info["exif"] = exif.tobytes()
    return result


def _model():
    global _trustmark
    if _trustmark is None:
        try:
            from trustmark import TrustMark
            _trustmark = TrustMark(verbose=False, model_type="Q")
        except Exception:
            from .common import Unavailable
            raise Unavailable("trustmark_not_installed")
    return _trustmark


def _read_bits(image):
    secret, present, _schema = _model().decode(image.convert("RGB"), MODE="binary")
    if not present or not secret:
        return None
    return [1 if c == "1" else 0 for c in str(secret) if c in "01"]


def watermark_detect_image(data, fmt):
    bits = _read_bits(_open(data, fmt))
    found = match_payload(bits) if bits else None
    return {"scheme": "com.adobe.trustmark.Q", "found": bits is not None, "payload_match": found is not None, "disclosure": found}


def watermark_embed_image(data, fmt, disclosure):
    source = _open(data, fmt)
    if min(source.size) < 150:
        raise MarkingError("picture_too_small_for_watermark")
    model = _model()
    bits = payload_bits(disclosure, model.schemaCapacity())
    alpha = source.getchannel("A") if source.mode in ("RGBA", "LA") else None
    marked = model.encode(source.convert("RGB"), "".join(str(b) for b in bits), MODE="binary")
    if alpha is not None:
        marked.putalpha(alpha)
    out = _save(_with_exif(marked, source), source, fmt, data)
    # Read it back from the encoded file: an unreadable watermark is not a watermark.
    check = watermark_detect_image(out, fmt)
    if not check["payload_match"] or check["disclosure"] != disclosure:
        raise MarkingError("watermark_not_readable")
    return out, check
