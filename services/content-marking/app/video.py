"""Video (MP4, MOV): the visible EU icon and the VideoSeal invisible watermark."""
import json
import subprocess
import tempfile
from pathlib import Path

import numpy as np
from PIL import Image

from .common import MarkingError, Unavailable, icon_box, icon_file, icon_style, limit, luminance, match_payload, payload_bits, run, tone_for

FORMATS = ("mp4", "mov")
_videoseal = None


def _probe(path):
    info = json.loads(run(["ffprobe", "-v", "error", "-show_format", "-show_streams", "-of", "json", str(path)], 60))
    video = next((s for s in info.get("streams", []) if s.get("codec_type") == "video" and s.get("disposition", {}).get("attached_pic") != 1), None)
    if not video:
        raise MarkingError("no_video_track")
    width, height = int(video["width"]), int(video["height"])
    rotation = 0
    for side in video.get("side_data_list", []):
        if "rotation" in side:
            rotation = int(side["rotation"]) % 360
    if rotation in (90, 270):
        width, height = height, width  # ffmpeg decodes upright; these are the sizes the viewer sees
    num, _, den = str(video.get("avg_frame_rate") or video.get("r_frame_rate") or "0/1").partition("/")
    fps = float(num) / float(den or 1) if float(den or 1) else 0.0
    duration = float(info["format"].get("duration", 0))
    if not 0 < duration <= limit("MARKING_VIDEO_MAX_SECONDS", 600, 3600):
        raise MarkingError("video_duration_out_of_bounds")
    if width * height > limit("MARKING_VIDEO_MAX_PIXELS", 2_073_600, 33_177_600) or not 1 <= fps <= 120:
        raise MarkingError("video_size_out_of_bounds")
    has_audio = any(s.get("codec_type") == "audio" for s in info.get("streams", []))
    return {"width": width, "height": height, "fps": fps, "rate": f"{num}/{den or 1}", "duration": duration,
            "frames": max(1, int(duration * fps)), "audio": has_audio}


def _frames(path, meta, indices):
    """The exact frames with these numbers, upright, as RGB arrays."""
    select = "+".join(f"eq(n\\,{i})" for i in indices)
    raw = run(["ffmpeg", "-nostdin", "-v", "error", "-i", str(path), "-vf", f"select='{select}'", "-fps_mode", "passthrough",
               "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], 900)
    size = meta["width"] * meta["height"] * 3
    return [np.frombuffer(raw[k * size:(k + 1) * size], dtype=np.uint8).reshape(meta["height"], meta["width"], 3).astype(np.float64)
            for k in range(len(raw) // size)]


def _sample(meta, count=6):
    last = max(0, int(meta["frames"] * 0.9) - 1)
    return sorted({round(last * k / max(1, count - 1)) for k in range(count)})


def _encode_options(target_format):
    return ["-c:v", "libx264", "-preset", "medium", "-crf", "16", "-pix_fmt", "yuv420p", "-movflags", "+faststart",
            "-f", "mov" if target_format == "mov" else "mp4"]


def icon_video(data, fmt, params=None):
    if fmt not in FORMATS:
        raise MarkingError("video_format_not_supported")
    style = icon_style(params)
    with Image.open(icon_file(style, "black")) as shape:
        aspect = shape.size[0] / shape.size[1]
    with tempfile.TemporaryDirectory(prefix="marking-") as directory:
        root = Path(directory)
        source, target = root / f"in.{fmt}", root / f"out.{fmt}"
        source.write_bytes(data)
        meta = _probe(source)
        x, y, width, height = icon_box(meta["width"], meta["height"], style, aspect)
        indices = _sample(meta, 12)
        before = _frames(source, meta, indices)
        if not before:
            raise MarkingError("video_unreadable")
        # One colour for the whole film (order 32): the one that stays visible on every sampled
        # frame, so the icon never changes colour during playback; a fixed colour is used as chosen.
        if style["tone"] == "auto":
            tone = tone_for([luminance(f[y:y + height, x:x + width].mean(axis=(0, 1))) for f in before])
        else:
            tone = style["tone"]
        icon_path = icon_file(style, tone)
        run(["ffmpeg", "-nostdin", "-v", "error", "-y", "-i", str(source), "-i", str(icon_path),
             "-filter_complex", f"[1:v]scale={width}:{height}:flags=lanczos[icon];[0:v][icon]overlay={x}:{y}:format=auto[out]",
             "-map", "[out]", "-map", "0:a?", "-c:a", "copy", "-fps_mode", "passthrough", *_encode_options(fmt), str(target)],
            limit("MARKING_VIDEO_TIMEOUT_SECONDS", 1500, 3600))
        out = target.read_bytes()
        after_meta = _probe(target)
        after = _frames(target, after_meta, indices)

    # Verification on the encoded film: the same frames show the icon in the box and the film elsewhere.
    if (after_meta["width"], after_meta["height"]) != (meta["width"], meta["height"]) or len(after) != len(before):
        raise MarkingError("icon_not_verified")
    icon = np.asarray(Image.open(icon_path).convert("RGBA").resize((width, height), Image.LANCZOS), dtype=np.float64)
    alpha = icon[..., 3:4] / 255
    for original, marked in zip(before, after):
        region = original[y:y + height, x:x + width]
        expected = icon[..., :3] * alpha + region * (1 - alpha)
        got = marked[y:y + height, x:x + width]
        outside = np.ones(original.shape[:2], dtype=bool)
        outside[y:y + height, x:x + width] = False
        if not (np.abs(got - expected).mean() <= 14 and np.abs(got - expected).mean() < np.abs(got - region).mean()
                and np.abs(marked - original)[outside].mean() <= 8):
            raise MarkingError("icon_not_verified")
    return out, {"verified": True, "tone": tone, "box": [x, y, width, height], "icon": style["kind"], "frames_checked": len(after)}


def _model():
    global _videoseal
    if _videoseal is None:
        try:
            import torch
            import videoseal
            device = "cuda" if torch.cuda.is_available() else "cpu"
            _videoseal = (videoseal.load("videoseal").to(device).eval(), device)
        except Exception:
            raise Unavailable("videoseal_not_installed")
    return _videoseal


def _read_bits(path, meta):
    import torch
    model, device = _model()
    frames = _frames(path, meta, _sample(meta, 24))
    if not frames:
        raise MarkingError("video_unreadable")
    clip = torch.from_numpy(np.stack(frames)).permute(0, 3, 1, 2).float().div(255).to(device)
    with torch.no_grad():
        message = model.extract_message(clip)
    return [int(b) for b in message.flatten().round().int().tolist()]


def watermark_detect_video(data, fmt):
    if fmt not in FORMATS:
        raise MarkingError("video_format_not_supported")
    with tempfile.TemporaryDirectory(prefix="marking-") as directory:
        source = Path(directory) / f"in.{fmt}"
        source.write_bytes(data)
        bits = _read_bits(source, _probe(source))
    match = match_payload(bits)
    # VideoSeal always returns bits; only a match with a Project Joy payload counts as found.
    return {"scheme": "VideoSeal", "found": match is not None, "payload_match": match is not None, "disclosure": match}


def watermark_embed_video(data, fmt, disclosure):
    import torch
    if fmt not in FORMATS:
        raise MarkingError("video_format_not_supported")
    model, device = _model()
    with tempfile.TemporaryDirectory(prefix="marking-") as directory:
        root = Path(directory)
        source, target = root / f"in.{fmt}", root / f"out.{fmt}"
        source.write_bytes(data)
        meta = _probe(source)
        width, height = meta["width"], meta["height"]
        frame_bytes = width * height * 3
        chunk = limit("MARKING_VIDEO_CHUNK_FRAMES", 16, 64)
        bits = None
        reader = subprocess.Popen(["ffmpeg", "-nostdin", "-v", "error", "-i", str(source), "-fps_mode", "passthrough",
                                   "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], stdout=subprocess.PIPE)
        writer = subprocess.Popen(["ffmpeg", "-nostdin", "-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgb24",
                                   "-s", f"{width}x{height}", "-r", meta["rate"], "-i", "-", "-i", str(source),
                                   "-map", "0:v:0", "-map", "1:a?", "-c:a", "copy", *_encode_options(fmt), str(target)],
                                  stdin=subprocess.PIPE)
        try:
            while True:
                raw = reader.stdout.read(frame_bytes * chunk)
                count = len(raw) // frame_bytes
                if count == 0:
                    break
                clip = torch.from_numpy(np.frombuffer(raw[:count * frame_bytes], dtype=np.uint8).reshape(count, height, width, 3).copy())
                clip = clip.permute(0, 3, 1, 2).float().div(255).to(device)
                with torch.no_grad():
                    if bits is None:
                        probe = model.embed(clip[:1], is_video=False)
                        bits = payload_bits(disclosure, int(probe["msgs"].shape[-1]))
                    message = torch.tensor([bits], dtype=torch.float32, device=device)
                    marked = model.embed(clip, is_video=True, msgs=message)["imgs_w"]
                writer.stdin.write(marked.clamp(0, 1).mul(255).round().byte().permute(0, 2, 3, 1).cpu().numpy().tobytes())
            writer.stdin.close()
            if reader.wait(60) != 0 or writer.wait(limit("MARKING_VIDEO_TIMEOUT_SECONDS", 1500, 3600)) != 0 or bits is None:
                raise MarkingError("media_processing_failed")
        finally:
            for process in (reader, writer):
                if process.poll() is None:
                    process.kill()
        out = target.read_bytes()
    check = watermark_detect_video(out, fmt)
    if not check["payload_match"] or check["disclosure"] != disclosure:
        raise MarkingError("watermark_not_readable")
    return out, check
