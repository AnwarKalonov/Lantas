#!/usr/bin/env python3
"""Lantas Kokoro TTS sidecar.

Runs thewh1teagle/kokoro-onnx (https://github.com/thewh1teagle/kokoro-onnx,
MIT) on this computer and serves an OpenAI-compatible speech endpoint on
loopback. Nothing leaves the machine.

  GET  /health            -> {"ok", "ready", "loading", "error", "voices", ...}
  GET  /voices            -> {"voices": [...]}
  GET  /v1/models         -> one "kokoro" model
  POST /v1/audio/speech   -> audio/wav for {"input", "voice", "speed", ...}

The model and voices file are downloaded once by the Lantas desktop app into
~/.lantas/kokoro/models. This script needs only Python 3.10-3.13 and the
kokoro-onnx package.
"""

from __future__ import annotations

import argparse
import io
import json
import os
import re
import signal
import sys
import threading
import time
import wave
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any

# Kokoro v1.0 English voices. The voices file ships more languages; these are
# the ones the Lantas voice picker offers.
DEFAULT_VOICES = [
    "af_heart",
    "af_bella",
    "af_nicole",
    "af_aoede",
    "af_kore",
    "af_sarah",
    "af_alloy",
    "af_nova",
    "af_sky",
    "af_jessica",
    "af_river",
    "am_fenrir",
    "am_michael",
    "am_puck",
    "am_onyx",
    "am_echo",
    "am_eric",
    "am_liam",
    "am_adam",
    "am_santa",
    "bf_emma",
    "bf_isabella",
    "bf_alice",
    "bf_lily",
    "bm_george",
    "bm_fable",
    "bm_lewis",
    "bm_daniel",
]

LANG_BY_PREFIX = {
    "af": "en-us",
    "am": "en-us",
    "bf": "en-gb",
    "bm": "en-gb",
    "ef": "es",
    "em": "es",
    "ff": "fr-fr",
    "hf": "hi",
    "hm": "hi",
    "if": "it",
    "im": "it",
    "jf": "ja",
    "jm": "ja",
    "pf": "pt-br",
    "pm": "pt-br",
    "zf": "cmn",
    "zm": "cmn",
}

MAX_INPUT = 4000
MAX_CHUNK = 420

_state: dict[str, Any] = {
    "kokoro": None,
    "ready": False,
    "loading": False,
    "error": "",
    "voices": list(DEFAULT_VOICES),
}
_load_lock = threading.Lock()
_synth_lock = threading.Lock()


def language_for_voice(voice: str) -> str:
    name = (voice or "").strip().lower()
    if len(name) < 2:
        return "en-us"
    return LANG_BY_PREFIX.get(name[:2], "en-us")


def split_text(text: str, limit: int = MAX_CHUNK) -> list[str]:
    """Splits long text into sentence-sized chunks Kokoro can speak reliably."""
    clean = re.sub(r"\s+", " ", text or "").strip()
    if not clean:
        return []
    pieces = re.split(r"(?<=[.!?;:])\s+", clean)
    chunks: list[str] = []
    current = ""
    for piece in pieces:
        piece = piece.strip()
        if not piece:
            continue
        if len(piece) > limit:
            if current:
                chunks.append(current)
                current = ""
            for index in range(0, len(piece), limit):
                part = piece[index : index + limit].strip()
                if part:
                    chunks.append(part)
            continue
        if current and len(current) + 1 + len(piece) > limit:
            chunks.append(current)
            current = piece
        else:
            current = f"{current} {piece}".strip() if current else piece
    if current:
        chunks.append(current)
    return chunks[:16]


def load_model(model_path: str, voices_path: str) -> None:
    """Loads kokoro-onnx once in the background so /health answers at once."""
    with _load_lock:
        if _state["ready"]:
            return
        _state["loading"] = True
        _state["error"] = ""
    try:
        import numpy  # noqa: F401
        from kokoro_onnx import Kokoro

        try:
            kokoro = Kokoro(model_path, voices_path)
        except Exception as first_error:
            # The quantised graph uses ConvInteger, which some ONNX Runtime
            # builds on macOS do not implement. Use the full-precision model
            # beside it when it is on disk, then tell the user how to fix it.
            message = f"{type(first_error).__name__}: {first_error}"
            full = re.sub(r"\.int8\.onnx$", ".onnx", model_path)
            if full != model_path and os.path.isfile(full):
                kokoro = Kokoro(full, voices_path)
            elif "ConvInteger" in message or "NOT_IMPLEMENTED" in message:
                raise RuntimeError(
                    "The quantised Kokoro model needs ConvInteger, which this ONNX Runtime cannot run. "
                    "Install or update Kokoro in Lantas to download the full-precision model."
                ) from first_error
            else:
                raise
        voices = list(DEFAULT_VOICES)
        try:
            listed = kokoro.get_voices()
            if listed:
                voices = sorted(str(item) for item in listed)
        except Exception:
            pass
        with _load_lock:
            _state["kokoro"] = kokoro
            _state["voices"] = voices
            _state["ready"] = True
            _state["error"] = ""
    except Exception as error:  # pragma: no cover - depends on the local install
        message = f"{type(error).__name__}: {error}"
        message = re.sub(r"\s+", " ", message).strip()[:300]
        with _load_lock:
            _state["error"] = message or "Kokoro could not load."
    finally:
        with _load_lock:
            _state["loading"] = False


def wait_for_model(timeout: float = 120.0):
    deadline = time.time() + timeout
    while time.time() < deadline:
        with _load_lock:
            if _state["ready"] and _state["kokoro"] is not None:
                return _state["kokoro"]
            if _state["error"]:
                raise RuntimeError(_state["error"])
        time.sleep(0.1)
    raise RuntimeError("Kokoro is still loading. Try again in a moment.")


def synthesize(text: str, voice: str, speed: float, lang: str):
    import numpy as np

    kokoro = wait_for_model()
    try:
        available = set(str(item) for item in kokoro.get_voices())
    except Exception:
        available = set()
    if available and voice not in available:
        raise ValueError(f"Voice '{voice}' is not in the Kokoro voices file.")

    chunks = split_text(text)
    if not chunks:
        raise ValueError("Add text to speak.")

    pieces = []
    rate = 24000
    for chunk in chunks:
        samples, sample_rate = kokoro.create(
            chunk,
            voice=voice,
            speed=speed,
            lang=lang,
        )
        array = np.asarray(samples, dtype=np.float32).reshape(-1)
        if array.size == 0:
            continue
        pieces.append(array)
        rate = int(sample_rate)

    if not pieces:
        raise ValueError("Kokoro made no audio for that text.")

    if len(pieces) == 1:
        return pieces[0], rate
    silence = np.zeros(int(rate * 0.12), dtype=np.float32)
    joined = []
    for index, array in enumerate(pieces):
        if index:
            joined.append(silence)
        joined.append(array)
    return np.concatenate(joined), rate


def wav_bytes(samples, rate: int) -> bytes:
    import numpy as np

    pcm = (np.clip(samples, -1.0, 1.0) * 32767.0).astype("<i2")
    buffer = io.BytesIO()
    with wave.open(buffer, "wb") as handle:
        handle.setnchannels(1)
        handle.setsampwidth(2)
        handle.setframerate(int(rate))
        handle.writeframes(pcm.tobytes())
    return buffer.getvalue()


def health_payload() -> dict[str, Any]:
    with _load_lock:
        ready = bool(_state["ready"])
        loading = bool(_state["loading"])
        error = str(_state["error"] or "")
        voices = list(_state["voices"])
    return {
        "ok": ready,
        "ready": ready,
        "loading": loading,
        "error": error,
        "engine": "kokoro-onnx",
        "model": "kokoro-v1.0",
        "voices": voices,
    }


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    server_version = "LantasKokoro/1.0"

    def log_message(self, fmt: str, *args: Any) -> None:  # noqa: A003
        return

    def _send_bytes(self, status: int, body: bytes, content_type: str) -> None:
        try:
            self.send_response(status)
            self.send_header("content-type", content_type)
            self.send_header("content-length", str(len(body)))
            self.send_header("connection", "close")
            self.send_header("access-control-allow-origin", "*")
            self.send_header("access-control-allow-headers", "content-type, authorization")
            self.send_header("access-control-allow-methods", "GET, POST, OPTIONS")
            self.end_headers()
            self.wfile.write(body)
        except Exception:
            pass

    def _send_json(self, status: int, payload: dict[str, Any]) -> None:
        self._send_bytes(status, json.dumps(payload).encode("utf-8"), "application/json")

    def do_OPTIONS(self) -> None:  # noqa: N802 - stdlib naming
        self._send_bytes(204, b"", "text/plain")

    def do_GET(self) -> None:  # noqa: N802
        path = self.path.split("?", 1)[0].rstrip("/") or "/"
        if path == "/health":
            self._send_json(200, health_payload())
            return
        if path in ("/voices", "/v1/voices"):
            self._send_json(200, {"voices": health_payload()["voices"]})
            return
        if path in ("/models", "/v1/models"):
            self._send_json(
                200,
                {"object": "list", "data": [{"id": "kokoro", "object": "model", "owned_by": "lantas"}]},
            )
            return
        self._send_json(404, {"error": {"message": "Unknown route."}})

    def do_POST(self) -> None:  # noqa: N802
        path = self.path.split("?", 1)[0].rstrip("/")
        if path != "/v1/audio/speech":
            self._send_json(404, {"error": {"message": "Unknown route."}})
            return
        try:
            length = int(self.headers.get("content-length") or "0")
        except ValueError:
            length = 0
        if length <= 0 or length > 600_000:
            self._send_json(400, {"error": {"message": "Send a small JSON body."}})
            return
        raw = self.rfile.read(length)
        try:
            body = json.loads(raw.decode("utf-8"))
        except Exception:
            self._send_json(400, {"error": {"message": "The request body is not valid JSON."}})
            return
        if not isinstance(body, dict):
            self._send_json(400, {"error": {"message": "The request body must be a JSON object."}})
            return
        text = str(body.get("input") or body.get("text") or "").strip()
        if not text:
            self._send_json(400, {"error": {"message": "Add text in the input field."}})
            return
        voice = str(body.get("voice") or "af_heart").strip() or "af_heart"
        try:
            speed = float(body.get("speed") or 1.0)
        except (TypeError, ValueError):
            speed = 1.0
        speed = min(2.0, max(0.5, speed))
        lang = str(body.get("lang") or body.get("language") or "").strip().lower()
        if not lang or lang in ("en", "english"):
            lang = language_for_voice(voice)
        text = re.sub(r"\s+", " ", text)[:MAX_INPUT]
        try:
            with _synth_lock:
                samples, rate = synthesize(text, voice, speed, lang)
            audio = wav_bytes(samples, rate)
            self._send_bytes(200, audio, "audio/wav")
        except ValueError as error:
            self._send_json(400, {"error": {"message": str(error)[:300]}})
        except Exception as error:
            self._send_json(500, {"error": {"message": f"Kokoro could not speak: {error}"[:300]}})


def main() -> int:
    parser = argparse.ArgumentParser(description="Lantas Kokoro TTS server")
    parser.add_argument("--model", required=True, help="Path to kokoro-v1.0.int8.onnx")
    parser.add_argument("--voices", required=True, help="Path to voices-v1.0.bin")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8790)
    args = parser.parse_args()

    if not os.path.isfile(args.model):
        print(f"Kokoro model file not found: {args.model}", file=sys.stderr, flush=True)
        return 2
    if not os.path.isfile(args.voices):
        print(f"Kokoro voices file not found: {args.voices}", file=sys.stderr, flush=True)
        return 2

    loader = threading.Thread(
        target=load_model,
        args=(args.model, args.voices),
        name="kokoro-load",
        daemon=True,
    )
    loader.start()

    server = ThreadingHTTPServer((args.host, args.port), Handler)
    server.daemon_threads = True

    def stop(*_args: Any) -> None:
        threading.Thread(target=server.shutdown, daemon=True).start()

    try:
        signal.signal(signal.SIGTERM, stop)
        signal.signal(signal.SIGINT, stop)
    except Exception:
        pass

    print(f"Kokoro server on http://{args.host}:{args.port}", flush=True)
    try:
        server.serve_forever(poll_interval=0.4)
    finally:
        server.server_close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
