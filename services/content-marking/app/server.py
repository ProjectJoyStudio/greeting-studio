"""Project Joy content-marking worker: a small authenticated HTTP service.

POST /v1/run   body = the file; header X-Marking-Job = base64url(JSON job); header
               X-Marking-Signature = HMAC-SHA256(MARKING_WORKER_SECRET, X-Marking-Job) in hex.
               The job names the SHA-256 of the body, so the signature covers the file too.
               Answer: body = the marked file (empty for detection and validation), header
               X-Marking-Result = base64url(JSON result) and X-Marking-Result-Signature.
GET  /healthz  liveness only.

The worker has no database, storage, wallet or provider access. It keeps nothing after a request.
Prepared source: never built, deployed or run.
"""
import base64
import hashlib
import hmac
import json
import os
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from .common import MarkingError, limit

CONTRACT = "pj-marking-v1"
_slots = threading.BoundedSemaphore(limit("MARKING_CONCURRENCY", 1, 8))
_running = set()
_running_lock = threading.Lock()


def _dispatch(job, data):
    op, fmt, params = job["op"], job["format"], job.get("params", {}) or {}
    disclosure = params.get("disclosure")
    if op == "icon_image":
        from .images import icon_image
        return icon_image(data, fmt)
    if op == "icon_video":
        from .video import icon_video
        return icon_video(data, fmt)
    if op in ("watermark_embed", "watermark_detect"):
        media = job.get("media")
        if media == "image":
            from .images import watermark_detect_image, watermark_embed_image
            return watermark_embed_image(data, fmt, disclosure) if op == "watermark_embed" else (b"", watermark_detect_image(data, fmt))
        if media == "video":
            from .video import watermark_detect_video, watermark_embed_video
            return watermark_embed_video(data, fmt, disclosure) if op == "watermark_embed" else (b"", watermark_detect_video(data, fmt))
        if media == "audio":
            from .audio import watermark_detect_audio, watermark_embed_audio
            return watermark_embed_audio(data, fmt, disclosure) if op == "watermark_embed" else (b"", watermark_detect_audio(data, fmt))
        raise MarkingError("media_not_supported", 400)
    if op == "credentials_sign":
        from .credentials import credentials_sign
        return credentials_sign(data, fmt, params)
    if op == "credentials_validate":
        from .credentials import credentials_validate
        return b"", credentials_validate(data, fmt)
    raise MarkingError("unknown_operation", 400)


class Handler(BaseHTTPRequestHandler):
    server_version = "marking"

    def log_message(self, *_args):  # no request lines, headers or bodies in logs
        return

    def _json(self, status, body, headers=None):
        payload = json.dumps(body).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(payload)))
        self.send_header("Cache-Control", "no-store")
        for name, value in (headers or {}).items():
            self.send_header(name, value)
        self.end_headers()
        self.wfile.write(payload)

    def do_GET(self):
        self._json(200, {"ok": True}) if self.path == "/healthz" else self._json(404, {"error": "not_found"})

    def do_POST(self):
        secret = os.environ.get("MARKING_WORKER_SECRET", "").encode()
        if self.path != "/v1/run":
            return self._json(404, {"error": "not_found"})
        if len(secret) < 32:
            return self._json(503, {"error": "worker_not_configured"})
        header = self.headers.get("X-Marking-Job", "")
        signature = self.headers.get("X-Marking-Signature", "")
        if not header or not hmac.compare_digest(hmac.new(secret, header.encode(), hashlib.sha256).hexdigest(), signature):
            return self._json(401, {"error": "unauthorized"})
        try:
            job = json.loads(base64.urlsafe_b64decode(header + "=" * (-len(header) % 4)))
            size = int(self.headers.get("Content-Length", "0"))
            fresh = abs(time.time() - float(job["issued_at"])) <= 300
            key = str(job["job_key"])[:200]
        except Exception:
            return self._json(400, {"error": "bad_request"})
        if job.get("contract") != CONTRACT or not fresh:
            return self._json(400, {"error": "bad_request"})
        if not 0 < size <= limit("MARKING_INPUT_MAX_BYTES", 67_108_864, 536_870_912):
            return self._json(413, {"error": "file_too_large"})
        data = self.rfile.read(size)
        if len(data) != size or hashlib.sha256(data).hexdigest() != job.get("body_sha256"):
            return self._json(400, {"error": "body_mismatch"})

        with _running_lock:
            if key in _running:
                return self._json(409, {"error": "already_running"})
            if not _slots.acquire(blocking=False):
                return self._json(503, {"error": "busy"}, {"Retry-After": "5"})
            _running.add(key)
        try:
            output, detail = _dispatch(job, data)
        except MarkingError as error:
            return self._json(error.status, {"error": error.code})
        except Exception:
            # Never expose file contents, paths, keys or library messages.
            return self._json(500, {"error": "marking_failed"})
        finally:
            with _running_lock:
                _running.discard(key)
            _slots.release()

        result = {"contract": CONTRACT, "job_key": key, "op": job["op"], "input_sha256": job["body_sha256"],
                  "output_sha256": hashlib.sha256(output).hexdigest(), "output_size": len(output),
                  "finished_at": int(time.time()), "detail": detail}
        encoded = base64.urlsafe_b64encode(json.dumps(result).encode()).decode().rstrip("=")
        self.send_response(200)
        self.send_header("Content-Type", "application/octet-stream")
        self.send_header("Content-Length", str(len(output)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Marking-Result", encoded)
        self.send_header("X-Marking-Result-Signature", hmac.new(secret, encoded.encode(), hashlib.sha256).hexdigest())
        self.end_headers()
        self.wfile.write(output)


if __name__ == "__main__":
    ThreadingHTTPServer(("0.0.0.0", int(os.environ.get("PORT", "8080"))), Handler).serve_forever()
