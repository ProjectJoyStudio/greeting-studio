"""C2PA content credentials with the c2pa-python library (the C2PA reference implementation).

Signing needs Project Joy's own certificate chain and private key, given to the worker only through
the host's secret store:
  C2PA_SIGN_CERT_CHAIN_PEM   the signing certificate followed by its intermediates (PEM)
  C2PA_SIGN_PRIVATE_KEY_PEM  the private key (PEM, PKCS#8)
  C2PA_SIGN_ALG              es256 (default), es384, es512, ps256, ps384, ps512 or ed25519
  C2PA_TSA_URL               optional RFC 3161 time-stamp service
Trust is evaluated only against anchors the operator supplies:
  C2PA_TRUST_ANCHORS_PEM     the trust list (PEM); without it nothing is ever reported as trusted
  C2PA_OCSP_FETCH            "1" lets the library fetch revocation status (an outside request)
Without the certificate and key, signing answers "signing_certificate_not_configured". No key or
certificate is generated here, and a self-made certificate is never reported as trusted.
"""
import hashlib
import io
import json
import os

from .common import MarkingError, Unavailable

MIME = {"jpeg": "image/jpeg", "png": "image/png", "webp": "image/webp", "mp4": "video/mp4", "mov": "video/quicktime",
        "wav": "audio/wav", "mp3": "audio/mpeg"}
AI_SOURCES = ("trainedAlgorithmicMedia", "compositeWithTrainedAlgorithmicMedia")
_configured = False


def _library():
    global _configured
    try:
        import c2pa
    except Exception:
        raise Unavailable("c2pa_library_not_installed")
    if not _configured:
        anchors = os.environ.get("C2PA_TRUST_ANCHORS_PEM", "").strip()
        settings = {"verify": {"verify_trust": bool(anchors), "ocsp_fetch": os.environ.get("C2PA_OCSP_FETCH") == "1"}}
        if anchors:
            settings["trust"] = {"trust_anchors": anchors}
        c2pa.load_settings(json.dumps(settings))
        _configured = True
    return c2pa


def _signer_fingerprint():
    chain = os.environ.get("C2PA_SIGN_CERT_CHAIN_PEM", "").strip()
    return hashlib.sha256(chain.encode()).hexdigest() if chain else None


def credentials_validate(data, fmt):
    if fmt not in MIME:
        raise MarkingError("credentials_format_not_supported")
    c2pa = _library()
    try:
        store = json.loads(c2pa.Reader(MIME[fmt], io.BytesIO(data)).json())
    except Exception as error:
        if "ManifestNotFound" in type(error).__name__ or "not found" in str(error).lower():
            return {"state": "missing", "trusted": False, "trust_configured": bool(os.environ.get("C2PA_TRUST_ANCHORS_PEM")), "indicates_ai": False}
        raise MarkingError("credentials_unreadable")
    reported = str(store.get("validation_state", "")).lower()
    problems = [str(s.get("code", "")) for s in store.get("validation_status", []) or []]
    # "trusted" only when the library itself says so; with no trust list configured it never does.
    state = "trusted" if reported == "trusted" else "valid" if reported == "valid" else "invalid" if reported == "invalid" else "unverifiable"
    active = (store.get("manifests") or {}).get(store.get("active_manifest") or "", {})
    sources = [a.get("digitalSourceType", "") for assertion in active.get("assertions", []) if str(assertion.get("label", "")).startswith("c2pa.actions")
               for a in (assertion.get("data", {}) or {}).get("actions", [])]
    info = active.get("signature_info", {}) or {}
    return {
        "state": state, "trusted": state == "trusted", "trust_configured": bool(os.environ.get("C2PA_TRUST_ANCHORS_PEM")),
        "revocation_fetch": os.environ.get("C2PA_OCSP_FETCH") == "1", "problems": problems[:20],
        "indicates_ai": any(str(s).endswith(AI_SOURCES) for s in sources),
        "signer": str(info.get("issuer", ""))[:200], "claim_generator": str(active.get("claim_generator", ""))[:200],
        "has_parent": any(i.get("relationship") == "parentOf" for i in active.get("ingredients", []) or []),
    }


def credentials_sign(data, fmt, params):
    if fmt not in MIME:
        raise MarkingError("credentials_format_not_supported")
    chain = os.environ.get("C2PA_SIGN_CERT_CHAIN_PEM", "").strip()
    key = os.environ.get("C2PA_SIGN_PRIVATE_KEY_PEM", "").strip()
    if not chain or not key:
        raise Unavailable("signing_certificate_not_configured")
    c2pa = _library()
    source_type = str(params.get("digital_source_type", ""))
    if not source_type.endswith(AI_SOURCES):
        raise MarkingError("unknown_digital_source_type", 400)

    # Credentials already in the file are kept as the parent ingredient when they are not broken.
    previous = credentials_validate(data, fmt)
    keep_parent = previous["state"] in ("valid", "trusted")
    manifest = {
        "claim_generator_info": [{"name": "Project Joy", "version": str(params.get("rule_version", ""))[:40]}],
        "assertions": [{"label": "c2pa.actions", "data": {"actions": [
            {"action": "c2pa.edited" if keep_parent else "c2pa.created", "digitalSourceType": source_type}]}}],
    }
    try:
        info = c2pa.C2paSignerInfo(alg=os.environ.get("C2PA_SIGN_ALG", "es256").encode(), sign_cert=chain.encode(),
                                   private_key=key.encode(), ta_url=os.environ.get("C2PA_TSA_URL", "").encode())
        signer = c2pa.Signer.from_info(info)
        builder = c2pa.Builder(manifest)
        if keep_parent:
            builder.add_ingredient({"title": "source", "relationship": "parentOf"}, MIME[fmt], io.BytesIO(data))
        out = io.BytesIO()
        builder.sign(signer, MIME[fmt], io.BytesIO(data), out)
    except Exception:
        raise MarkingError("credentials_signing_failed", 500)
    signed = out.getvalue()
    check = credentials_validate(signed, fmt)
    if check["state"] not in ("valid", "trusted") or not check["indicates_ai"] or (keep_parent and not check["has_parent"]):
        raise MarkingError("credentials_not_verified")
    return signed, {**check, "kept_previous": keep_parent, "signer_fingerprint": _signer_fingerprint()}
