"""Сервис эмбеддингов Mango Music.

POST /embed  {"url": "https://..."}  ->  {"dim": 512, "vec": [...], "model": "...", "cached": bool}
GET  /healthz                        ->  {"state": "ok|loading|error", "model": "...", "device": "...", "cached": N}
"""

from __future__ import annotations

import hashlib
import os
import pathlib
import sys
import tempfile
import threading
import time
import urllib.request

from fastapi import FastAPI, HTTPException
from fastapi.responses import JSONResponse
from pydantic import BaseModel

MODEL_DEFAULT = "OpenMuQ/MuQ-MuLan-large"
SAMPLE_RATE = 24000
# Модель ждёт ровно 10 секунд: длинное аудио режем на клипы и усредняем латенты.
CLIP_SAMPLES = SAMPLE_RATE * 10
# Потолок скачивания. 8 МБ не хватало: локальные файлы библиотеки доходят до 9 МБ,
# и они выпадали из профиля вкуса (422 «файл больше 8 МБ»). Превью iTunes в разы меньше,
# так что лимит нужен только против случайного гигабайтного файла, а не против трека.
# 24 МБ — это ~10 минут в 320 kbps; задаётся через EMBEDDER_MAX_BYTES.
MAX_BYTES = int(os.environ.get("EMBEDDER_MAX_BYTES", str(24 * 1024 * 1024)))
UA = "MangoMusic/1.0 (+local personal music app)"

HERE = pathlib.Path(__file__).resolve().parent
# Собранный PyInstaller exe распаковывается во временную папку, поэтому пути
# рядом с __file__ там не работают. Корень приложения — папка самого exe.
FROZEN = bool(getattr(sys, "frozen", False))
APP_DIR = pathlib.Path(sys.executable).resolve().parent if FROZEN else HERE.parent


def _default_models_dir() -> pathlib.Path:
    """Где искать audio.onnx: в собранном exe — рядом с ним, в дереве — embedder/models."""
    if FROZEN:
        for cand in (APP_DIR / "models", APP_DIR / "_internal" / "models", HERE / "models"):
            if cand.is_dir():
                return cand
        return APP_DIR / "models"
    return HERE / "models"


MODELS_DIR = pathlib.Path(os.environ.get("EMBEDDER_MODELS", _default_models_dir()))


def model_path() -> pathlib.Path:
    """Путь к ONNX-модели. EMBEDDER_ONNX главнее всего: так модель можно унести."""
    override = os.environ.get("EMBEDDER_ONNX")
    return pathlib.Path(override) if override else MODELS_DIR / "audio.onnx"


def _default_cache_dir() -> pathlib.Path:
    """Кэш векторов: в дереве — .tmp/embed-cache, у собранного exe — его data/tmp."""
    if FROZEN:
        return APP_DIR / "data" / "tmp" / "embed-cache"
    return HERE.parent / ".tmp" / "embed-cache"


CACHE_DIR = pathlib.Path(os.environ.get("EMBEDDER_CACHE", _default_cache_dir()))

# Веса модели (~2,5 ГБ) храним в проекте: запись в %USERPROFILE%\.cache блокируется песочницей.
os.environ.setdefault("HF_HOME", os.environ.get("EMBEDDER_HF_HOME", str(APP_DIR / ".hf")))
os.environ.setdefault("HF_HUB_CACHE", str(pathlib.Path(os.environ["HF_HOME"]) / "hub"))


# Быстрый режим ставится в ОТДЕЛЬНУЮ папку, а не в рабочий venv: неудачная
# загрузка torch на 2.7 ГБ не должна оставлять приложение без эмбеддера.
# Папка подключается к sys.path ПОСЛЕДНЕЙ: torch из неё виден, а numpy,
# onnxruntime и muq по-прежнему берутся из venv — их версии не перетираются.
# У собранного приложения __file__ лежит в embedder/_internal, а хаб кладёт torch
# в <установка>/embedder/.venv-gpu — рядом с mango-embedder.exe. Поэтому в
# замороженном режиме считаем от APP_DIR, в дереве — от папки embedder.
def gpu_dir(frozen: bool | None = None, app_dir: pathlib.Path | None = None,
            here: pathlib.Path | None = None) -> pathlib.Path:
    """Куда ставится torch. В бандле __file__ лежит в embedder/_internal, а хаб
    кладёт .venv-gpu рядом с exe — поэтому в замороженном режиме считаем от APP_DIR."""
    override = os.environ.get('EMBEDDER_GPU_DIR')
    if override:
        return pathlib.Path(override)
    is_frozen = FROZEN if frozen is None else frozen
    base = (app_dir or APP_DIR) if is_frozen else (here or HERE)
    return base / ".venv-gpu"


GPU_DIR = gpu_dir()


def _use_gpu_dir() -> bool:
    """Подключить torch из .venv-gpu, если он там уже стоит."""
    if not (GPU_DIR / "torch").is_dir():
        return False
    p = str(GPU_DIR)
    if p not in sys.path:
        sys.path.append(p)
    return True


GPU_DIR_ACTIVE = _use_gpu_dir()


class EmbedRequest(BaseModel):
    url: str


def download_audio(url: str, attempts: int = 3) -> bytes:
    """Скачать превью. Повторы — потому что у людей разная связь:
    CDN отдаёт 502 на мёртвых треках, а на плохом канале рвётся таймаут."""
    last = None
    for i in range(max(1, attempts)):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA})
            with urllib.request.urlopen(req, timeout=30) as resp:
                data = resp.read(MAX_BYTES + 1)
            if len(data) > MAX_BYTES:
                raise ValueError(f"файл больше {MAX_BYTES // (1024 * 1024)} МБ")
            if not data:
                raise ValueError("пустой ответ")
            return data
        except Exception as err:  # noqa: BLE001 — сеть, а не логика
            last = err
            # 4xx кроме 408/429 повторять бессмысленно: трек мёртв
            code = getattr(err, "code", None)
            if isinstance(code, int) and 400 <= code < 500 and code not in (408, 429):
                break
            if i + 1 < attempts:
                time.sleep(0.6 * (i + 1))
    raise last if last else ValueError("не удалось скачать")


def decode_audio(audio: bytes, sample_rate: int = SAMPLE_RATE):
    """Декодирует mp3/m4a/ogg в моно float32 через ffmpeg.

    iTunes отдаёт m4a, а libsndfile его не читает — поэтому всегда ffmpeg.
    """
    import shutil
    import subprocess

    import numpy as np

    # ffmpeg: env -> рядом с приложением -> PATH -> типовые места.
    # Рядом с приложением ищем первым: в поставке ffmpeg лежит в bin/, и на
    # машине друга в PATH его может не быть вовсе.
    ffmpeg = os.environ.get("FFMPEG")
    if not ffmpeg:
        for cand in (
            APP_DIR / "bin" / "ffmpeg.exe",
            APP_DIR / "ffmpeg.exe",
        ):
            if cand.is_file():
                ffmpeg = str(cand)
                break
    if not ffmpeg:
        ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        for cand in ("C:/ffmpeg/bin/ffmpeg.exe", "C:/Program Files/ffmpeg/bin/ffmpeg.exe"):
            if os.path.isfile(cand):
                ffmpeg = cand
                break
    if not ffmpeg:
        raise ValueError("ffmpeg не найден: задайте FFMPEG или добавьте его в PATH")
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
    """Torch-модель, только аудио-башня.

    Текстовая башня (xlm-roberta + text transformer, ~2.4 ГБ) не используется:
    сервис считает только аудио-векторы. Выкидываем её сразу после загрузки —
    VRAM падает с ~4 ГБ до 1.35 ГБ, скорость остаётся (замер: 591 трек/мин на GPU).
    """

    def __init__(self, model_id: str = MODEL_DEFAULT, device: str | None = None):
        import torch

        self.model_id = model_id
        self.device = device or ("cuda" if torch.cuda.is_available() else "cpu")
        self.model = None

    def load(self) -> None:
        import torch
        from muq import MuQMuLan

        try:
            model = MuQMuLan.from_pretrained(self.model_id)
        except TypeError as err:
            # huggingface_hub при отсутствии config.json в кэше зовёт cls(**kwargs)
            # без config — наружу летит «MuQMuLan.__init__() missing 1 required
            # positional argument: 'config'», по которому причину не угадать.
            if "config" not in str(err):
                raise
            raise RuntimeError(
                f"torch-модели {self.model_id} нет в кэше HF ({os.environ['HF_HOME']}). "
                "Скачать её неоткуда: HF CDN закрыт. Возьмите ONNX-набор "
                "(embedder/models/audio.onnx) или задайте EMBEDDER_BACKEND=onnx."
            ) from err
        # Аудио-башня не зависит от текстовой: если текст не нужен, освобождаем память.
        if os.environ.get("EMBEDDER_TEXT_TOWER", "0") != "1":
            try:
                model.mulan.text = None
            except Exception:  # noqa: BLE001 — структура модели может измениться
                pass
        self.model = model.to(self.device).eval()
        if self.device == "cuda":
            print(f"embedder: torch {torch.cuda.get_device_name(0)} (без текстовой башни)", flush=True)
        else:
            print("embedder: torch cpu (без текстовой башни)", flush=True)

    def embed(self, audio: bytes) -> list[float]:
        import torch

        if self.model is None:
            self.load()
        wav = decode_audio(audio)
        wavs = torch.from_numpy(wav.copy()).unsqueeze(0).to(self.device)
        with torch.no_grad():
            emb = self.model.extract_audio_latents(wavs)
        return emb.squeeze(0).detach().cpu().float().tolist()


def embed_threads() -> int:
    """Сколько потоков отдать ONNX.

    Половина ядер, но не больше 8 — инференсу больше не помогает, зато
    отбирает CPU у плеера. Та же формула, что в tools/hardware.mjs: иначе
    мастер обещает один срок, а засев идёт втрое медленнее обещанного.
    EMBEDDER_THREADS переопределяет (ставит приложение при запуске).
    """
    raw = str(os.environ.get("EMBEDDER_THREADS", "")).strip()
    if raw:
        try:
            return max(1, min(32, int(raw)))
        except ValueError:
            pass
    try:
        cores = os.cpu_count() or 2
    except Exception:  # noqa: BLE001 — не повод не стартовать
        cores = 2
    return max(2, min(8, cores // 2))


class OnnxEmbedder:
    """Аудио-башня MuQ-MuLan в ONNX: без torch и без текстовой башни.

    Вектора совпадают с оригиналом (cosine 1.00000000, max abs diff 1.3e-05),
    поэтому старые векторы в базе остаются валидными. Экономия: torch+CUDA 4.2 ГБ
    и текстовая башня ~1.3 ГБ. Скорость на CPU по замерам: 6–18 треков/мин
    (превью в 3 клипа, 16 потоков) — час на тысячу треков, а не минуты.
    """

    # тот же id, что у torch-версии: пространство векторов идентично, менять нельзя
    model_id = MODEL_DEFAULT
    device = "cpu-onnx"

    def __init__(self, path: str | None = None):
        self.path = pathlib.Path(path or str(model_path()))
        self.model = None

    def load(self) -> None:
        import onnxruntime as ort

        if not self.path.exists():
            raise FileNotFoundError(f"нет файла модели: {self.path}")
        # Потоки считаем от ядер (см. embed_threads), а не жёсткие 2:
        # на 16 ядрах это 8 потоков вместо 2, то есть засев в разы быстрее.
        threads = embed_threads()
        opts = ort.SessionOptions()
        opts.intra_op_num_threads = threads
        opts.add_session_config_entry("session.intra_op.allow_spinning", "0")
        opts.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
        self.model = ort.InferenceSession(str(self.path), sess_options=opts, providers=["CPUExecutionProvider"])
        self.input_name = self.model.get_inputs()[0].name
        print(f"embedder: onnx {self.path.name}, потоков {threads}", flush=True)

    def embed(self, audio: bytes) -> list[float]:
        import numpy as np

        if self.model is None:
            self.load()
        wav = decode_audio(audio).astype("float32")
        if wav.size == 0:
            raise ValueError("пустой звук")
        # Нарезка как в оригинале (MuQMuLan._get_all_clips): целые клипы по 10 с,
        # а хвост добивается НАЧАЛОМ трека, не нулями. От этого зависит вектор:
        # с нулями cosine падал до 0.99988 вместо 1.0.
        total = len(wav)
        acc = None
        clips = 0
        start = 0
        while start + CLIP_SAMPLES <= total:
            chunk = wav[start : start + CLIP_SAMPLES]
            out = self.model.run(None, {self.input_name: chunk.reshape(1, -1)})[0].ravel()
            acc = out if acc is None else acc + out
            clips += 1
            start += CLIP_SAMPLES
        if start < total:
            tail = wav[start:]
            head = wav[: CLIP_SAMPLES - tail.size]
            chunk = np.concatenate([tail, head])
            out = self.model.run(None, {self.input_name: chunk.reshape(1, -1)})[0].ravel()
            acc = out if acc is None else acc + out
            clips += 1
        if acc is None:
            raise ValueError("нет клипов для эмбеддинга")
        vec = acc / clips
        norm = float(np.linalg.norm(vec))
        if norm > 0:
            vec = vec / norm
        return vec.astype("float32").tolist()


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
app.state.paused = False
_lock = threading.Lock()
# GPU не любит параллельный вызов модели из потоков: инференс только по одному.
_infer_lock = threading.Lock()


def lower_priority() -> None:
    """Ниже обычного: фоновая работа не должна отбирать CPU у игры и плеера."""
    if os.name != "nt":
        return
    try:
        import ctypes

        BELOW_NORMAL_PRIORITY_CLASS = 0x00004000
        handle = ctypes.windll.kernel32.GetCurrentProcess()
        ctypes.windll.kernel32.SetPriorityClass(handle, BELOW_NORMAL_PRIORITY_CLASS)
    except Exception:  # noqa: BLE001 — приоритет не критичен
        pass


lower_priority()


def torch_model_cached(model_id: str | None = None) -> bool:
    """Лежит ли torch-модель в кэше HF. Без сети скачать её неоткуда: CDN закрыт.

    Нужна, чтобы не выбирать torch только по наличию CUDA. Иначе на машине с
    видеокартой, но без весов, каждый /embed падает, хотя рядом лежит рабочий
    ONNX-набор — ровно этот случай и случился при сборке.
    """
    mid = model_id or os.environ.get("EMBEDDER_MODEL", MODEL_DEFAULT)
    repo = "models--" + mid.replace("/", "--")
    snapshots = pathlib.Path(os.environ["HF_HOME"]) / "hub" / repo / "snapshots"
    try:
        return any((d / "config.json").is_file() for d in snapshots.iterdir())
    except OSError:
        return False


def pick_backend() -> str:
    """Какой бэкенд брать. Машины у людей разные, поэтому решаем по факту.

    auto (по умолчанию):
      GPU есть + torch стоит  -> torch  (591 трек/мин, VRAM 1.35 ГБ)
      иначе ONNX на месте     -> onnx   (без torch; 6–18 треков/мин на CPU)
      иначе torch на CPU      -> torch
    """
    want = os.environ.get("EMBEDDER_BACKEND", "auto").strip().lower()
    if want in ("onnx", "torch"):
        return want
    onnx_ok = model_path().exists()
    if FROZEN:
        # В бандле torch нет, но человек мог доставить его кнопкой в настройках:
        # тогда он лежит в .venv-gpu рядом с exe и уже подключён к sys.path.
        # Без весов MuQ torch-путь не стартует — остаёмся на ONNX.
        if not GPU_DIR_ACTIVE:
            return "onnx" if onnx_ok else "torch"
        try:
            import torch  # noqa: PLC0415 — только для проверки CUDA

            has_cuda = bool(torch.cuda.is_available())
        except Exception:  # noqa: BLE001 — битый torch не должен ронять выбор
            has_cuda = False
        if has_cuda and onnx_ok and not torch_model_cached():
            return "onnx"
        return "torch" if has_cuda else ("onnx" if onnx_ok else "torch")
    try:
        import torch  # noqa: PLC0415 — импорт тяжёлый, только для проверки

        has_cuda = bool(torch.cuda.is_available())
    except Exception:  # noqa: BLE001 — torch может не стоять вовсе
        has_cuda = False
        if onnx_ok:
            return "onnx"
        return "torch"
    if has_cuda:
        # CUDA есть, но весов может не быть: тогда ONNX — единственный рабочий путь.
        if onnx_ok and not torch_model_cached():
            return "onnx"
        return "torch"
    return "onnx" if onnx_ok else "torch"


def get_model():
    if app.state.model is None:
        backend = pick_backend()
        onnx_path = model_path()
        if backend == "onnx":
            app.state.model = OnnxEmbedder(str(onnx_path))
        else:
            model_id = os.environ.get("EMBEDDER_MODEL", MODEL_DEFAULT)
            try:
                app.state.model = MuqEmbedder(model_id, os.environ.get("EMBEDDER_DEVICE"))
            except Exception:
                if not auto_fallback_available():
                    raise
                app.state.model = OnnxEmbedder(str(onnx_path))
    return app.state.model


def auto_fallback_available() -> bool:
    return os.environ.get('EMBEDDER_BACKEND', 'auto') == 'auto' and model_path().is_file()


def fetch_audio(url: str) -> bytes:
    return download_audio(url)


def cache_path(sha: str) -> pathlib.Path:
    return CACHE_DIR / f"{sha}.json"


_last_inference = 0.0


def release_idle(seconds: int) -> bool:
    # Не ждём окончания расчёта и не выгружаем модель из-под него.
    if not _infer_lock.acquire(blocking=False):
        return False
    try:
        model = app.state.model
        if getattr(model, 'model', None) is None or time.monotonic() - _last_inference < seconds:
            return False
        model.model = None
        import gc
        gc.collect()
        if isinstance(model, MuqEmbedder) and str(model.device).startswith('cuda'):
            import torch
            torch.cuda.empty_cache()
        return True
    finally:
        _infer_lock.release()


@app.on_event('startup')
def prepare_service() -> None:
    # Для /healthz нужен выбранный бэкенд, а веса — только при промахе кэша.
    try:
        model = get_model()
        if isinstance(model, OnnxEmbedder) and not model.path.is_file():
            raise FileNotFoundError(model.path)
        app.state.state = 'ok'
    except Exception as err:
        app.state.state = 'error'
        print(f'embedder: {err}', flush=True)

    raw = os.environ.get('EMBEDDER_IDLE_SECONDS', '300')
    seconds = int(raw) if raw.isdecimal() and len(raw) <= 6 else 300
    stop = app.state.idle_stop = threading.Event()

    def reap() -> None:
        while not stop.wait(min(seconds, 30)):
            release_idle(seconds)

    if seconds:
        threading.Thread(target=reap, daemon=True).start()


@app.on_event('shutdown')
def stop_reaper() -> None:
    app.state.idle_stop.set()


@app.get("/healthz")
def healthz():
    model = app.state.model
    return {
        "state": app.state.state,
        "model": getattr(model, "model_id", None) or os.environ.get("EMBEDDER_MODEL", MODEL_DEFAULT),
        "device": getattr(model, "device", None),
        "backend": "onnx" if isinstance(model, OnnxEmbedder) else ("torch" if isinstance(model, MuqEmbedder) else None),
        "cached": app.state.cache_hits,
        'loaded': getattr(model, 'model', None) is not None,
    }


def guard_paused() -> None:
    if getattr(app.state, "paused", False):
        # 503, а не очередь: клиент (catalog-embed) умеет ждать и повторить.
        raise HTTPException(status_code=503, detail="paused: идёт воспроизведение")


def embed_one(url: str) -> dict:
    if not url.startswith(("http://", "https://")):
        raise HTTPException(status_code=422, detail="url должен быть http(s)")
    try:
        audio = fetch_audio(url)
    except Exception as err:  # noqa: BLE001 — наружу отдаём текст, не трейс
        raise HTTPException(status_code=422, detail=f"download: {err}") from err

    sha = hashlib.sha256(audio).hexdigest();
    path = cache_path(sha)
    with _lock:
        if path.exists():
            import json

            data = json.loads(path.read_text(encoding="utf-8"))
            app.state.cache_hits += 1
            return {**data, "cached": True}

    global _last_inference
    t0 = time.time()
    with _infer_lock:
        guard_paused()
        try:
            model = get_model()
            try:
                vec = model.embed(audio)
            except Exception:
                if not isinstance(model, MuqEmbedder) or not auto_fallback_available():
                    raise
                print('embedder: GPU недоступен, повтор на CPU', flush=True)
                model = app.state.model = OnnxEmbedder(str(model_path()))
                vec = model.embed(audio)
            app.state.state = 'ok'
        except Exception as err:  # noqa: BLE001
            app.state.state = 'error'
            raise HTTPException(status_code=422, detail=f'model: {err}') from err
        finally:
            _last_inference = time.monotonic()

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


@app.post("/embed")
def embed(body: EmbedRequest):
    guard_paused()
    return embed_one(body.url)


class EmbedBatchRequest(BaseModel):
    urls: list[str]
    workers: int = 4


@app.post("/embed-batch")
def embed_batch(body: EmbedBatchRequest):
    """Пачка URL: скачивание и декод идут в потоках, инференс — по одному под замком.

    Смысл: пока GPU считает трек, следующий уже качается; раньше 0.6 с накладных
    на трек были последовательными (замер Фазы A: 42 трека/мин).
    """
    guard_paused()
    urls = [u for u in body.urls if isinstance(u, str)]
    if not urls:
        return {"ok": [], "failed": []}
    ok: list[dict] = []
    failed: list[dict] = []

    def work(url: str) -> None:
        try:
            ok.append({**embed_one(url), "url": url})
        except HTTPException as err:
            failed.append({"url": url, "error": str(err.detail)[:160]})
        except Exception as err:  # noqa: BLE001
            failed.append({"url": url, "error": str(err)[:160]})

    from concurrent.futures import ThreadPoolExecutor

    with ThreadPoolExecutor(max_workers=max(1, min(8, body.workers))) as pool:
        list(pool.map(work, urls))
    return {"ok": ok, "failed": failed, "paused": getattr(app.state, "paused", False)}


@app.post("/pause")
def pause():
    app.state.paused = True
    return {"paused": True}


@app.post("/resume")
def resume():
    app.state.paused = False
    return {"paused": False}


@app.get("/state")
def state():
    return {"paused": getattr(app.state, "paused", False), "state": app.state.state, "cacheHits": app.state.cache_hits}


@app.exception_handler(Exception)
async def unhandled(_request, exc):  # pragma: no cover
    app.state.state = "error"
    return JSONResponse(status_code=500, content={"error": str(exc)})
