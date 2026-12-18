"""What this worker can do, for the website's readiness page (order 32).

Facts about the installation only: which libraries and icon pictures are present, whether a signing
certificate and a trust list are configured, and until when the certificate is valid. Never a key,
a certificate, a secret, a host name or a file. Nothing is loaded or run to answer."""
import hashlib
import importlib.util
import os
import shutil
from datetime import datetime, timezone

from .common import ICONS, limit


def _has(module):
    try:
        return importlib.util.find_spec(module) is not None
    except Exception:
        return False


def _certificate(chain):
    """Validity of the first certificate of the chain; unknown when it cannot be read here."""
    if not chain:
        return {"present": False}
    info = {"present": True, "fingerprint": hashlib.sha256(chain.encode()).hexdigest()[:16],
            "chain_length": chain.count("BEGIN CERTIFICATE"), "not_after": None, "expired": None}
    try:
        from cryptography import x509
        cert = x509.load_pem_x509_certificate(chain.encode())
        try:
            not_after = cert.not_valid_after_utc
        except AttributeError:
            not_after = cert.not_valid_after.replace(tzinfo=timezone.utc)
        info["not_after"] = not_after.isoformat()
        info["expired"] = not_after <= datetime.now(timezone.utc)
    except Exception:
        pass
    return info


def capabilities():
    chain = os.environ.get("C2PA_SIGN_CERT_CHAIN_PEM", "").strip()
    anchors = os.environ.get("C2PA_TRUST_ANCHORS_PEM", "").strip()
    hosts = [h for h in os.environ.get("MARKING_STORAGE_HOSTS", "").split(",") if h.strip()]
    return {
        "icons": sorted(p.stem for p in ICONS.glob("*.png")),
        "libraries": {
            "pillow": _has("PIL"), "ffmpeg": shutil.which("ffmpeg") is not None, "trustmark": _has("trustmark"),
            "videoseal": _has("videoseal"), "audioseal": _has("audioseal"), "c2pa": _has("c2pa"),
        },
        "signing": {
            "certificate": _certificate(chain),
            "private_key": bool(os.environ.get("C2PA_SIGN_PRIVATE_KEY_PEM", "").strip()),
            "timestamp_authority": bool(os.environ.get("C2PA_TSA_URL", "").strip()),
        },
        "trust": {
            "anchors": bool(anchors), "anchor_count": anchors.count("BEGIN CERTIFICATE"),
            "revocation_fetch": os.environ.get("C2PA_OCSP_FETCH") == "1",
        },
        "storage_hosts": len(hosts),
        "concurrency": limit("MARKING_CONCURRENCY", 1, 8),
    }
