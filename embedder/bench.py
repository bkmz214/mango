"""Замер модели эмбеддингов на одном треке.

Скачивает аудио по URL, считает вектор, печатает размерность и время.

    python embedder/bench.py --url https://...mp3 --out .tmp/vec.json
"""

from __future__ import annotations

import argparse
import json
import pathlib
import tempfile
import time
import urllib.request

MODEL_ID = "OpenMuQ/MuQ-MuLan-large"
SAMPLE_RATE = 24000
MAX_BYTES = 8 * 1024 * 1024


def download(url: str, dest: pathlib.Path) -> int:
    with urllib.request.urlopen(url, timeout=30) as resp:
        data = resp.read(MAX_BYTES + 1)
    if len(data) > MAX_BYTES:
        raise ValueError(f"файл больше {MAX_BYTES} байт")
    dest.write_bytes(data)
    return len(data)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--url", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--model", default=MODEL_ID)
    ap.add_argument("--device", default=None)
    args = ap.parse_args()

    import librosa
    import torch
    from muq import MuQMuLan

    device = args.device or ("cuda" if torch.cuda.is_available() else "cpu")
    if device == "cuda":
        print(f"gpu: {torch.cuda.get_device_name(0)}")

    t0 = time.time()
    mulan = MuQMuLan.from_pretrained(args.model).to(device).eval()
    print(f"модель загружена за {time.time() - t0:.1f} с на {device}")

    with tempfile.TemporaryDirectory() as tmp:
        audio_path = pathlib.Path(tmp) / "track.audio"
        size = download(args.url, audio_path)
        print(f"аудио: {size / 1024:.0f} КБ")

        t0 = time.time()
        wav, _sr = librosa.load(str(audio_path), sr=SAMPLE_RATE, mono=True)
        wavs = torch.tensor(wav, dtype=torch.float32).unsqueeze(0).to(device)
        with torch.no_grad():
            emb = mulan(wavs=wavs)
        elapsed = time.time() - t0

    vec = emb.squeeze(0).detach().cpu().float().tolist()
    out = pathlib.Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(
        json.dumps({"model": args.model, "dim": len(vec), "seconds": round(elapsed, 3), "vec": vec}),
        encoding="utf-8",
    )
    print(f"dim={len(vec)}  инференс={elapsed:.2f} с  файл={out}")
