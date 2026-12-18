"""Sound: the AudioSeal invisible watermark (WAV, MP3, FLAC)."""
import json
import tempfile
from pathlib import Path

from .common import MarkingError, Unavailable, limit, match_payload, payload_bits, run

CODECS = {"wav": None, "mp3": "libmp3lame", "flac": "flac"}
_models = None


def _load():
    global _models
    if _models is None:
        try:
            import torch
            from audioseal import AudioSeal
            device = "cuda" if torch.cuda.is_available() else "cpu"
            _models = (AudioSeal.load_generator("audioseal_wm_16bits").to(device).eval(),
                       AudioSeal.load_detector("audioseal_detector_16bits").to(device).eval(), device)
        except Exception:
            raise Unavailable("audioseal_not_installed")
    return _models


def _probe(path):
    info = json.loads(run(["ffprobe", "-v", "error", "-show_format", "-show_streams", "-of", "json", str(path)], 60))
    streams = [s for s in info.get("streams", []) if s.get("codec_type") == "audio"]
    if len(streams) != 1:
        raise MarkingError("one_audio_track_required")
    duration = float(info["format"].get("duration", 0))
    if not 0 < duration <= limit("MARKING_AUDIO_MAX_SECONDS", 1800, 7200):
        raise MarkingError("audio_duration_out_of_bounds")
    return streams[0], info["format"]


def _decode(path, root):
    import soundfile
    import torch
    wav = root / "decoded.wav"
    run(["ffmpeg", "-nostdin", "-v", "error", "-y", "-i", str(path), "-map", "0:a:0", "-c:a", "pcm_f32le", str(wav)], 600)
    samples, rate = soundfile.read(str(wav), dtype="float32", always_2d=True)
    return torch.from_numpy(samples.T.copy()), rate  # (channels, samples)


def _detect(tensor, rate):
    import torch
    import torchaudio
    _generator, detector, device = _load()
    mono = torchaudio.functional.resample(tensor.mean(dim=0, keepdim=True), rate, 16000)
    with torch.no_grad():
        probability, message = detector.detect_watermark(mono.unsqueeze(0).to(device), 16000)
    bits = [int(b) for b in message.flatten().round().int().tolist()]
    return float(probability), bits


def watermark_detect_audio(data, fmt):
    if fmt not in CODECS:
        raise MarkingError("audio_format_not_supported")
    with tempfile.TemporaryDirectory(prefix="marking-") as directory:
        root = Path(directory)
        source = root / f"in.{fmt}"
        source.write_bytes(data)
        _probe(source)
        probability, bits = _detect(*_decode(source, root))
    found = probability >= 0.9
    match = match_payload(bits, 1.0) if found else None
    return {"scheme": "AudioSeal", "found": found, "payload_match": match is not None, "disclosure": match}


def watermark_embed_audio(data, fmt, disclosure):
    import soundfile
    import torch
    import torchaudio
    if fmt not in CODECS:
        raise MarkingError("audio_format_not_supported")
    generator, _detector, device = _load()
    with tempfile.TemporaryDirectory(prefix="marking-") as directory:
        root = Path(directory)
        source = root / f"in.{fmt}"
        source.write_bytes(data)
        stream, container = _probe(source)
        tensor, rate = _decode(source, root)
        # The model works on 16 kHz mono; its watermark signal is resampled back and added to every channel.
        mono = torchaudio.functional.resample(tensor.mean(dim=0, keepdim=True), rate, 16000)
        message = torch.tensor([payload_bits(disclosure, 16)], dtype=torch.int32, device=device)
        with torch.no_grad():
            signal = generator.get_watermark(mono.unsqueeze(0).to(device), 16000, message=message).squeeze(0).cpu()
        signal = torchaudio.functional.resample(signal, 16000, rate)
        length = min(signal.shape[-1], tensor.shape[-1])
        marked = tensor.clone()
        marked[:, :length] = (tensor[:, :length] + signal[:, :length]).clamp(-1.0, 1.0)
        raw = root / "marked.wav"
        soundfile.write(str(raw), marked.T.numpy(), rate, subtype="FLOAT")
        target = root / f"out.{fmt}"
        if fmt == "wav":
            codec = stream.get("codec_name") if str(stream.get("codec_name", "")).startswith("pcm_") else "pcm_s16le"
            options = ["-c:a", codec]
        elif fmt == "mp3":
            kbps = max(192, min(320, int(int(stream.get("bit_rate") or container.get("bit_rate") or 192000) / 1000)))
            options = ["-c:a", "libmp3lame", "-b:a", f"{kbps}k"]
        else:
            options = ["-c:a", "flac"]
        run(["ffmpeg", "-nostdin", "-v", "error", "-y", "-i", str(raw), *options, "-map_metadata", "-1", str(target)], 600)
        out = target.read_bytes()
    check = watermark_detect_audio(out, fmt)
    if not check["payload_match"] or check["disclosure"] != disclosure:
        raise MarkingError("watermark_not_readable")
    return out, check
