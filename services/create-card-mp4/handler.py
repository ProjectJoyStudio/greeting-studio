"""Separate RunPod worker source, not executed by the Project Joy web server.

One stored PNG + one complete stored audio track -> one H.264/AAC MP4.
This worker has no provider keys or database access and never deletes storage.
"""
import hashlib
import json
import os
from pathlib import Path
import subprocess
import tempfile
import struct
import shutil
import resource
from urllib.parse import urlparse

import requests
import runpod


def limit(name, default, maximum):
    value = int(os.environ.get(name, str(default)))
    if not 1 <= value <= maximum:
        raise ValueError("invalid_worker_limit")
    return value


def checked_url(value, output=False):
    if not isinstance(value, str):
        raise ValueError("missing_storage_url")
    parsed = urlparse(value)
    allowed = {item.strip().lower() for item in os.environ.get("CARD_MEDIA_ALLOWED_HOSTS", "").split(",") if item.strip()}
    if (parsed.scheme != "https" or not parsed.hostname or parsed.username or parsed.password
            or parsed.port not in (None, 443) or parsed.hostname.lower() not in allowed):
        raise ValueError("storage_host_not_allowed")
    if output and not parsed.hostname.lower().endswith(".r2.cloudflarestorage.com"):
        raise ValueError("output_must_be_r2")
    return value


def download(url, destination, limit):
    with requests.get(checked_url(url), stream=True, timeout=(15, 120), allow_redirects=False) as response:
        response.raise_for_status()
        if response.status_code != 200:
            raise ValueError("storage_redirect_not_allowed")
        size = 0
        with destination.open("wb") as target:
            for chunk in response.iter_content(256 * 1024):
                size += len(chunk)
                if size > limit:
                    raise ValueError("input_too_large")
                target.write(chunk)
        if not size:
            raise ValueError("empty_input")


def probe(path):
    result = subprocess.run(["ffprobe", "-v", "error", "-show_format", "-show_streams", "-of", "json", str(path)],
                            check=True, capture_output=True, timeout=60)
    return json.loads(result.stdout)


def handler(job):
    payload = job.get("input", {})
    if payload.get("contract") != "create-card-static-mp4-v1":
        return {"error": "unsupported_contract"}
    try:
        output_url = checked_url(payload.get("output_put_url"), output=True)
        with tempfile.TemporaryDirectory(prefix="create-card-") as directory:
            root = Path(directory)
            job_timeout = limit("CARD_JOB_TIMEOUT_SECONDS", 1800, 3600)
            threads = limit("CARD_FFMPEG_THREADS", 2, 8)
            output_limit = limit("CARD_OUTPUT_MAX_BYTES", 268435456, 1073741824)
            minimum_disk = limit("CARD_TEMP_DISK_MIN_BYTES", 1073741824, 8589934592)
            if shutil.disk_usage(root).free < minimum_disk:
                raise ValueError("insufficient_temporary_disk")
            picture, audio, video = root / "card.png", root / "song", root / "final.mp4"
            download(payload.get("image_url"), picture, limit("CARD_IMAGE_MAX_BYTES", 41943040, 83886080))
            download(payload.get("audio_url"), audio, limit("CARD_AUDIO_MAX_BYTES", 67108864, 314572800))
            with picture.open("rb") as source:
                if source.read(8) != b"\x89PNG\r\n\x1a\n":
                    raise ValueError("final_image_must_be_png")
                header = source.read(16)
                if len(header) != 16 or header[4:8] != b"IHDR":
                    raise ValueError("invalid_png_header")
                width, height = struct.unpack(">II", header[8:16])
                if not width or not height or width * height > limit("CARD_IMAGE_MAX_PIXELS", 16777216, 67108864):
                    raise ValueError("image_pixel_limit")
            source_info = probe(audio)
            audio_streams = [stream for stream in source_info.get("streams", []) if stream.get("codec_type") == "audio"]
            if len(audio_streams) != 1:
                raise ValueError("one_audio_track_required")
            duration = float(source_info["format"]["duration"])
            # Technical worker bound, not a customer price/duration entitlement.
            if not 0 < duration <= 3600:
                raise ValueError("audio_duration_out_of_worker_bounds")
            subprocess.run([
                "ffmpeg", "-nostdin", "-hide_banner", "-loglevel", "error", "-y",
                "-loop", "1", "-i", str(picture), "-i", str(audio),
                "-map", "0:v:0", "-map", "1:a:0", "-t", str(duration),
                "-vf", "pad=ceil(iw/2)*2:ceil(ih/2)*2", "-r", "12",
                "-c:v", "libx264", "-preset", "medium", "-tune", "stillimage",
                "-threads", str(threads), "-filter_threads", str(threads), "-crf", "18", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "192k",
                "-movflags", "+faststart", str(video),
            ], check=True, capture_output=True, timeout=max(1, job_timeout - 540), preexec_fn=lambda: resource.setrlimit(resource.RLIMIT_FSIZE, (output_limit, output_limit)))
            info = probe(video)
            streams = info.get("streams", [])
            visual = next((stream for stream in streams if stream.get("codec_type") == "video"), None)
            sound = next((stream for stream in streams if stream.get("codec_type") == "audio"), None)
            actual_duration = float(info["format"]["duration"])
            if not visual or not sound or visual.get("codec_name") != "h264" or sound.get("codec_name") != "aac":
                raise ValueError("encoding_not_verified")
            if abs(actual_duration - duration) > 0.15:
                raise ValueError("audio_duration_mismatch")
            digest = hashlib.sha256()
            with video.open("rb") as source:
                for chunk in iter(lambda: source.read(1024 * 1024), b""):
                    digest.update(chunk)
            size = video.stat().st_size
            if not 0 < size <= output_limit:
                raise ValueError("output_size_limit")
            with video.open("rb") as source:
                response = requests.put(output_url, data=source,
                                        headers={"Content-Type": "video/mp4", "Content-Length": str(size)},
                                        timeout=(15, 300), allow_redirects=False)
                response.raise_for_status()
                if response.status_code not in (200, 201, 204):
                    raise ValueError("output_upload_not_verified")
            return {"contract": "create-card-static-mp4-v1", "size_bytes": size,
                    "sha256": "sha256:" + digest.hexdigest(), "duration_seconds": actual_duration,
                    "audio_duration_seconds": duration, "video_codec": "h264", "audio_codec": "aac",
                    "width": visual["width"], "height": visual["height"]}
    except ValueError as error:
        return {"error": str(error)}
    except Exception:
        # Never expose signed input/output URLs or subprocess command lines.
        return {"error": "card_mp4_processing_failed"}


if __name__ == "__main__":
    runpod.serverless.start({"handler": handler})