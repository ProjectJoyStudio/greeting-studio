"""Project Joy content-marking worker: a small authenticated HTTP service.

POST /v1/run   body = the file; header X-Marking-Job = base64url(JSON job); header
               X-Marking-Signature = HMAC-SHA256(MARKING_WORKER_SECRET, X-Marking-Job) in hex.
               The job names the SHA-256 of the body, so the signature covers the file too.
               Answer: body = the marked file (empty for detection and validation), header
               X-Marking-Result = base64url(JSON result) and X-Marking-Result-Signature.
POST /v1/run-stored  for files too large to travel through the website (order 30). Body = the JSON
               job; header X-Marking-Signature = HMAC-SHA256 of that exact body. The job carries a
               short-lived read link to exactly one source object and, for operations that produce a
               file, a short-lived write link to exactly one target object, plus the source's SHA-256
               and size. Both links must point at a host listed in MARKING_STORAGE_HOSTS. The worker
               streams the source, refuses bytes that do not match, writes the verified result to the
               target and answers a JSON statement, signed in X-Marking-Result-Signature.
POST /v1/status  what this installation can do (order 32). Body = a small JSON request with a
               nonce; header X-Marking-Signature = HMAC-SHA256 of that exact body. The signed answer
               repeats the nonce and lists installed libraries and icon pictures, and whether a
               signing certificate and a trust list are configured. Never a key or a certificate.
GET  /healthz  liveness only.

The worker has no database, wallet or provider access and holds no storage credential: it can reach
only the objects a signed job names, for as long as their links live. It keeps nothing after a request.
Prepared source: never built, deployed or run.
"""
import base64
import hashlib
import hmac
import json
import os
import threading
import time
import urllib.parse
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from .common import MarkingError, limit

CONTRACT = "pj-marking-v1"
_slots = threading.BoundedSemaphore(limit("MARKING_CONCURRENCY", 1, 8))
_running = set()
_running_lock = threading.Lock()


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *_args, **_kwargs):  # a signed link is never followed elsewhere
        return None


_storage = urllib.request.build_opener(_NoRedirect)


def _storage_link(url):
    """True only for an https link to a storage host the operator listed (exact host names)."""
    hosts = [h.strip().lower() for h in os.environ.get("MARKING_STORAGE_HOSTS", "").split(",") if h.strip()]
    try:
        parts = urllib.parse.urlsplit(str(url))
        return (parts.scheme == "https" and parts.username is None and parts.password is None
                and parts.port in (None, 443) and (parts.hostname or "").lower() in hosts)
    except Exception:
        return False


def _fetch_source(url, sha256, size):
    """Streams the source object; any bytes other than the named ones are refused."""
    digest, chunks, total = hashlib.sha256(), [], 0
    try:
        with _storage.open(urllib.request.Request(url, method="GET"), timeout=limit("MARKING_STORAGE_TIMEOUT_SECONDS", 300, 1800)) as response:
            if response.status != 200:
                raise MarkingError("source_unavailable", 502)
            while True:
                chunk = response.read(1 << 20)
                if not chunk:
                    break
                total += len(chunk)
                if total > size:
                    raise MarkingError("source_mismatch", 409)
                digest.update(chunk)
                chunks.append(chunk)
    except MarkingError:
        raise
    except Exception:
        raise MarkingError("source_unavailable", 502)
    if total != size or digest.hexdigest() != sha256:
        raise MarkingError("source_mismatch", 409)
    return b"".join(chunks)


def _store_target(url, content_type, data):
    request = urllib.request.Request(url, data=data, method="PUT", headers={"Content-Type": content_type, "Content-Length": str(len(data))})
    try:
        with _storage.open(request, timeout=limit("MARKING_STORAGE_TIMEOUT_SECONDS", 300, 1800)) as response:
            if response.status not in (200, 201, 204):
                raise MarkingError("target_write_failed", 502)
    except MarkingError:
        raise
    except Exception:
        raise MarkingError("target_write_failed", 502)


def _dispatch(job, data):
    op, fmt, params = job["op"], job["format"], job.get("params", {}) or {}
    disclosure = params.get("disclosure")
    if op == "icon_image":
        from .images import icon_image
        return icon_image(data, fmt, params)
    if op == "icon_video":
        from .video import icon_video
        return icon_video(data, fmt, params)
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

    def _guarded(self, key, work):
        """One job per file at a time, within the concurrency limit. Returns the result or None after answering an error."""
        with _running_lock:
            if key in _running:
                self._json(409, {"error": "already_running"})
                return None
            if not _slots.acquire(blocking=False):
                self._json(503, {"error": "busy"}, {"Retry-After": "5"})
                return None
            _running.add(key)
        try:
            return work()
        except MarkingError as error:
            self._json(error.status, {"error": error.code})
        except Exception:
            # Never expose file contents, paths, links, keys or library messages.
            self._json(500, {"error": "marking_failed"})
        finally:
            with _running_lock:
                _running.discard(key)
            _slots.release()
        return None

    def do_POST(self):
        secret = os.environ.get("MARKING_WORKER_SECRET", "").encode()
        if self.path not in ("/v1/run", "/v1/run-stored", "/v1/status"):
            return self._json(404, {"error": "not_found"})
        if len(secret) < 32:
            return self._json(503, {"error": "worker_not_configured"})
        if self.path == "/v1/run-stored":
            return self._run_stored(secret)
        if self.path == "/v1/status":
            return self._status(secret)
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

        done = self._guarded(key, lambda: _dispatch(job, data))
        if done is None:
            return
        output, detail = done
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

    def _status(self, secret):
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            return self._json(400, {"error": "bad_request"})
        if not 0 < length <= 4096:
            return self._json(400, {"error": "bad_request"})
        body = self.rfile.read(length)
        signature = self.headers.get("X-Marking-Signature", "")
        if len(body) != length or not hmac.compare_digest(hmac.new(secret, body, hashlib.sha256).hexdigest(), signature):
            return self._json(401, {"error": "unauthorized"})
        try:
            ask = json.loads(body)
            fresh = abs(time.time() - float(ask["issued_at"])) <= 300
            nonce = str(ask["nonce"])[:80]
        except Exception:
            return self._json(400, {"error": "bad_request"})
        if ask.get("contract") != CONTRACT or ask.get("op") != "status" or not fresh or not nonce:
            return self._json(400, {"error": "bad_request"})
        from .status import capabilities
        payload = json.dumps({"contract": CONTRACT, "op": "status", "nonce": nonce, "answered_at": int(time.time()),
                              "capabilities": capabilities()}).encode()
        self._json_signed(payload, hmac.new(secret, payload, hashlib.sha256).hexdigest())

    def _run_stored(self, secret):
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            return self._json(400, {"error": "bad_request"})
        if not 0 < length <= 65_536:
            return self._json(400, {"error": "bad_request"})
        body = self.rfile.read(length)
        signature = self.headers.get("X-Marking-Signature", "")
        if len(body) != length or not hmac.compare_digest(hmac.new(secret, body, hashlib.sha256).hexdigest(), signature):
            return self._json(401, {"error": "unauthorized"})
        try:
            job = json.loads(body)
            fresh = abs(time.time() - float(job["issued_at"])) <= 300
            key = str(job["job_key"])[:200]
            source, target = str(job["source_url"]), job.get("target_url")
            sha256, size = str(job["source_sha256"]), int(job["source_size"])
            content_type = str(job.get("target_content_type", ""))[:100]
        except Exception:
            return self._json(400, {"error": "bad_request"})
        if job.get("contract") != CONTRACT or job.get("mode") != "stored" or not fresh:
            return self._json(400, {"error": "bad_request"})
        if not _storage_link(source) or (target is not None and (not _storage_link(target) or not content_type)):
            return self._json(400, {"error": "storage_link_not_allowed"})
        if not 0 < size <= limit("MARKING_STORED_MAX_BYTES", 536_870_912, 4_294_967_296):
            return self._json(413, {"error": "file_too_large"})

        def work():
            output, detail = _dispatch(job, _fetch_source(source, sha256, size))
            if target is not None:
                if not output:
                    raise MarkingError("no_output", 500)
                _store_target(str(target), content_type, output)
            return output, detail

        done = self._guarded(key, work)
        if done is None:
            return
        output, detail = done
        result = {"contract": CONTRACT, "mode": "stored", "job_key": key, "op": job["op"], "input_sha256": sha256,
                  "output_sha256": hashlib.sha256(output).hexdigest() if target is not None else None,
                  "output_size": len(output) if target is not None else 0,
                  "finished_at": int(time.time()), "detail": detail}
        payload = json.dumps(result).encode()
        self._json_signed(payload, hmac.new(secret, payload, hashlib.sha256).hexdigest())

    def _json_signed(self, payload, signature):
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(payload)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Marking-Result-Signature", signature)
        self.end_headers()
        self.wfile.write(payload)


if __name__ == "__main__":
    ThreadingHTTPServer(("0.0.0.0", int(os.environ.get("PORT", "8080"))), Handler).serve_forever()
