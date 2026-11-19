"""Сервис эмбеддингов Mango Music.

POST /embed  {"url": "https://..."}  ->  {"dim": 512, "vec": [...], "model": "...", "cached": bool}
GET  /healthz                        ->  {"state": "ok|loading|error", "model": "...", "device": "...", "cached": N}
"""

from __future__ import annotations

import hashlib
import os
import pathlib
import tempfile
import threading
import time
import urllib.request

from fastapi import FastAPI, HTTPException
from fastapi.responses import JSONResponse
from pydantic import BaseModel

MODEL_DEFAULT = "OpenMuQ/MuQ-MuLan-large"
SAMPLE_RATE = 24000
MAX_BYTES = 8 * 1024 * 1024
UA = "MangoMusic/1.0 (+local personal music app)"

HERE = pathlib.Path(__file__).resolve().parent
CACHE_DIR = pathlib.Path(os.environ.get("EMBEDDER_CACHE", HERE.parent / ".tmp" / "embed-cache"))

# Веса модели (~2,5 ГБ) храним в проекте: запись в %USERPROFILE%\.cache блокируется песочницей.
os.environ.setdefault("HF_HOME", os.environ.get("EMBEDDER_HF_HOME", str(HERE.parent / ".hf")))
os.environ.setdefault("HF_HUB_CACHE", str(pathlib.Path(os.environ["HF_HOME"]) / "hub"))


class EmbedRequest(BaseModel):
    url: str


def download_audio(url: str) -> bytes:
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=30) as resp:
        data = resp.read(MAX_BYTES + 1)
    if len(data) > MAX_BYTES:
        raise ValueError("файл больше 8 МБ")
    if not data:
        raise ValueError("пустой ответ")
    return data


def decode_audio(audio: bytes, sample_rate: int = SAMPLE_RATE):
    """Декодирует mp3/m4a/ogg в моно float32 через ffmpeg.

    iTunes отдаёт m4a, а libsndfile его не читает — поэтому всегда ffmpeg.
    """
    import shutil
    import subprocess

    import numpy as np

    ffmpeg = os.environ.get("FFMPEG") or shutil.which("ffmpeg") or r"C:\ffmpeg\bin\ffmpeg.exe"
    proc = subprocess.run(
        [ffmpeg, "-v", "error", "-i", "pipe:0", "-f", "f32le", "-ac", "1", "-ar", str(sample_rate), "pipe:1"],
        input=audio,
        capture_output=True,
        timeout=90,
    )
    if proc.returncode != 0 or not proc.stdout:
        err = proc.stderr.decode("utf-8", "replace")[:200] or "ffmpeg вернул пустой поток"
        raise ValueError(err)
    return np.frombuffer(proc.stdout, dtype="<f4")


class MuqEmbedder:
    """Настоящая модель. Грузится один раз, дальше живёт на GPU."""

    def __init__(self, model_id: str = MODEL_DEFAULT, device: str | None = None):
        import torch

        self.model_id = model_id
        self.device = device or ("cuda" if torch.cuda.is_available() else "cpu")
        self.model = None

    def load(self) -> None:
        import torch
        from muq import MuQMuLan

        self.model = MuQMuLan.from_pretrained(self.model_id).to(self.device).eval()
        if self.device == "cuda":
            print(f"embedder: {torch.cuda.get_device_name(0)}", flush=True)

    def embed(self, audio: bytes) -> list[float]:
        import torch

        if self.model is None:
            self.load()
        wav = decode_audio(audio)
        wavs = torch.from_numpy(wav.copy()).unsqueeze(0).to(self.device)
        with torch.no_grad():
            emb = self.model(wavs=wavs)
        return emb.squeeze(0).detach().cpu().float().tolist()


class FakeEmbedder:
    """Замена модели в тестах: детерминированный вектор по длине аудио."""

    model_id = "fake"
    device = "cpu"

    def load(self) -> None:  # pragma: no cover - тривиально
        return None

    def embed(self, audio: bytes) -> list[float]:
        seed = hashlib.sha256(audio).digest()
        return [((seed[i % 32] / 255.0) - 0.5) for i in range(512)]


app = FastAPI(title="Mango embedder")
app.state.model = None
app.state.state = "idle"
app.state.cache_hits = 0
_lock = threading.Lock()


def get_model():
    if app.state.model is None:
        model_id = os.environ.get("EMBEDDER_MODEL", MODEL_DEFAULT)
        app.state.model = MuqEmbedder(model_id, os.environ.get("EMBEDDER_DEVICE"))
    return app.state.model


def fetch_audio(url: str) -> bytes:
    return download_audio(url)


def cache_path(sha: str) -> pathlib.Path:
    return CACHE_DIR / f"{sha}.json"


@app.get("/healthz")
def healthz():
    return {
        "state": app.state.state,
        "model": getattr(app.state.model, "model_id", None) or os.environ.get("EMBEDDER_MODEL", MODEL_DEFAULT),
        "device": getattr(app.state.model, "device", None),
        "cached": app.state.cache_hits,
    }


@app.post("/embed")
def embed(body: EmbedRequest):
    if not body.url.startswith(("http://", "https://")):
        raise HTTPException(status_code=422, detail="url должен быть http(s)")
    try:
        audio = fetch_audio(body.url)
    except Exception as err:  # noqa: BLE001 — наружу отдаём текст, не трейс
        raise HTTPException(status_code=422, detail=f"download: {err}") from err

    sha = hashlib.sha256(audio).hexdigest()
    path = cache_path(sha)
    if path.exists():
        import json

        data = json.loads(path.read_text(encoding="utf-8"))
        app.state.cache_hits += 1
        return {**data, "cached": True}

    model = app.state.model or get_model()
    t0 = time.time()
    try:
        vec = model.embed(audio)
    except Exception as err:  # noqa: BLE001
        app.state.state = "error"
        raise HTTPException(status_code=422, detail=f"model: {err}") from err
    app.state.state = "ok"

    payload = {
        "dim": len(vec),
        "vec": vec,
        "model": getattr(model, "model_id", "unknown"),
        "seconds": round(time.time() - t0, 2),
    }
    with _lock:
        CACHE_DIR.mkdir(parents=True, exist_ok=True)
        import json

        path.write_text(json.dumps(payload), encoding="utf-8")
    return {**payload, "cached": False}


@app.exception_handler(Exception)
async def unhandled(_request, exc):  # pragma: no cover
    app.state.state = "error"
    return JSONResponse(status_code=500, content={"error": str(exc)})
