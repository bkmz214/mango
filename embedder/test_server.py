"""Тесты сервиса эмбеддингов: модель подменена, сеть не нужна."""

from __future__ import annotations

import pathlib
import sys
import tempfile

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))

import server  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402


def make_client(tmp: pathlib.Path) -> TestClient:
    server.CACHE_DIR = tmp
    server.app.state.model = server.FakeEmbedder()
    server.app.state.state = "ok"
    server.app.state.cache_hits = 0
    server.fetch_audio = lambda url: b"fake-audio-bytes-" + url.encode()  # noqa: ARG005
    return TestClient(server.app)


def test_packaged_gpu_dir_override(tmp_path, monkeypatch):
    target = tmp_path / 'embedder' / '.venv-gpu'
    monkeypatch.setenv('EMBEDDER_GPU_DIR', str(target))
    assert server.gpu_dir(True, tmp_path / 'build') == target


def test_gpu_load_failure_retries_on_cpu(tmp_path, monkeypatch):
    weights = tmp_path / 'audio.onnx'
    weights.write_bytes(b'onnx')
    monkeypatch.setenv('EMBEDDER_BACKEND', 'auto')
    monkeypatch.setattr(server, 'model_path', lambda: weights)
    monkeypatch.setattr(server, 'CACHE_DIR', tmp_path)
    monkeypatch.setattr(server, 'fetch_audio', str.encode)
    from types import SimpleNamespace
    monkeypatch.setattr(server.app, 'state', SimpleNamespace(paused=False, cache_hits=0, model=object.__new__(server.MuqEmbedder)))
    monkeypatch.setattr(server.MuqEmbedder, 'embed', lambda *_: (_ for _ in ()).throw(RuntimeError('CUDA failed')))
    monkeypatch.setattr(server.OnnxEmbedder, 'embed', lambda *_: [0.25])
    assert server.embed_one('http://e/1')['vec'] == [0.25]
    assert server.healthz()['backend'] == 'onnx'


def test_lazy_lifecycle(tmp_path, monkeypatch):
    weights = tmp_path / 'audio.onnx'
    weights.touch()
    monkeypatch.setattr(server, 'model_path', lambda: weights)
    monkeypatch.setattr(server, 'pick_backend', lambda: 'onnx')
    monkeypatch.setattr(server, 'CACHE_DIR', tmp_path)
    monkeypatch.setattr(server, 'fetch_audio', str.encode)
    monkeypatch.setattr(server.app.state, 'model', None)
    monkeypatch.setattr(server.app.state, 'paused', False)
    calls = []

    def infer(self, audio):
        if self.model is None:
            calls.append(audio)
            self.model = object()
        return [0.1] * 512

    monkeypatch.setattr(server.OnnxEmbedder, 'embed', infer)
    with TestClient(server.app) as client:
        health = client.get('/healthz').json()
        assert health['state'] == 'ok' and health['backend'] == 'onnx'
        assert not health['loaded']
        url = {'url': 'http://e/1'}
        assert not client.post('/embed', json=url).json()['cached']
        assert client.get('/healthz').json()['loaded']
        assert not server.release_idle(300)
        with server._infer_lock:
            assert not server.release_idle(0)
        assert server.release_idle(0)
        assert not client.get('/healthz').json()['loaded']
        assert client.post('/embed', json=url).json()['cached']
        assert not client.get('/healthz').json()['loaded']
        assert not client.post('/embed', json={'url': 'http://e/2'}).json()['cached']
        assert calls == [b'http://e/1', b'http://e/2']


def test_embed_returns_vector_of_model_dim():
    with tempfile.TemporaryDirectory() as tmp:
        client = make_client(pathlib.Path(tmp))
        r = client.post("/embed", json={"url": "http://e/a.mp3"})
        assert r.status_code == 200, r.text
        body = r.json()
        assert body["dim"] == 512
        assert len(body["vec"]) == 512
        assert body["cached"] is False


def test_second_call_is_cached():
    with tempfile.TemporaryDirectory() as tmp:
        client = make_client(pathlib.Path(tmp))
        first = client.post("/embed", json={"url": "http://e/same.mp3"}).json()
        second = client.post("/embed", json={"url": "http://e/same.mp3"}).json()
        assert first["cached"] is False
        assert second["cached"] is True
        assert second["vec"] == first["vec"]


def test_bad_url_is_422():
    with tempfile.TemporaryDirectory() as tmp:
        client = make_client(pathlib.Path(tmp))
        r = client.post("/embed", json={"url": "ftp://e/a.mp3"})
        assert r.status_code == 422


def test_download_failure_is_422_and_does_not_crash():
    with tempfile.TemporaryDirectory() as tmp:
        client = make_client(pathlib.Path(tmp))

        def boom(url):  # noqa: ARG001
            raise ValueError("нет сети")

        server.fetch_audio = boom
        r = client.post("/embed", json={"url": "http://e/dead.mp3"})
        assert r.status_code == 422
        assert "download" in r.json()["detail"]


def test_healthz_reports_model():
    with tempfile.TemporaryDirectory() as tmp:
        client = make_client(pathlib.Path(tmp))
        r = client.get("/healthz")
        assert r.status_code == 200
        assert r.json()["model"] == "fake"


def test_pause_blocks_embed_and_batch():
    """На паузе эмбеддер не берёт новую работу (идёт воспроизведение)."""
    from fastapi.testclient import TestClient

    import server

    client = TestClient(server.app)
    server.app.state.model = server.FakeEmbedder()
    client.post("/pause")
    assert client.get("/state").json()["paused"] is True
    r = client.post("/embed", json={"url": "http://127.0.0.1:1/x.mp3"})
    assert r.status_code == 503
    r = client.post("/embed-batch", json={"urls": ["http://127.0.0.1:1/x.mp3"]})
    assert r.status_code == 503
    client.post("/resume")
    assert client.get("/state").json()["paused"] is False


def test_max_bytes_covers_real_library_files():
    """Лимит скачивания больше 8 МБ: локальные файлы доходили до 9 МБ и выпадали
    из профиля вкуса с 422 «файл больше 8 МБ». Проверяем порог, а не конкретное число:
    важно, что он выше самого большого трека библиотеки и всё ещё ограничен."""
    assert server.MAX_BYTES > 9 * 1024 * 1024, "лимит снова режет обычные mp3"
    assert server.MAX_BYTES <= 64 * 1024 * 1024, "лимит вырос до «качай что угодно»"

def test_cpu_path_does_not_need_torch_or_muq():
    """Базовый набор зависимостей едет без torch: 5 ГБ всем подряд незачем.

    Быстрый режим ставится в отдельную .venv-gpu, поэтому ONNX-путь обязан
    работать при полностью недоступных torch/muq/transformers. Так и есть:
    они импортируются лениво, внутри MuqEmbedder. Проверяем это хуком на
    __import__, а не на глаз — иначе регрессия всплывёт только у друга.
    """
    import builtins
    import importlib

    blocked = ("torch", "muq", "transformers", "nnAudio", "x_clip")
    real = builtins.__import__

    def guard(name, *args, **kwargs):
        if str(name).split(".")[0] in blocked:
            raise ImportError("blocked: " + name)
        return real(name, *args, **kwargs)

    builtins.__import__ = guard
    try:
        sys.modules.pop("server", None)
        module = importlib.import_module("server")
        assert module.pick_backend() == "onnx", "без torch должен выбираться ONNX"
    finally:
        builtins.__import__ = real
        sys.modules.pop("server", None)
        importlib.import_module("server")


def test_torch_model_cached_false_for_missing_repo(monkeypatch, tmp_path):
    """Без весов в кэше torch не выбирается, даже если CUDA есть."""
    monkeypatch.setenv("HF_HOME", str(tmp_path))
    assert server.torch_model_cached("OpenMuQ/MuQ-MuLan-large") is False


def test_torch_model_cached_true_when_snapshot_has_config(monkeypatch, tmp_path):
    snap = tmp_path / "hub" / "models--OpenMuQ--MuQ-MuLan-large" / "snapshots" / "abc123"
    snap.mkdir(parents=True)
    (snap / "config.json").write_text("{}", encoding="utf-8")
    monkeypatch.setenv("HF_HOME", str(tmp_path))
    assert server.torch_model_cached("OpenMuQ/MuQ-MuLan-large") is True
    # чужой id в том же кэше — по-прежнему нет
    assert server.torch_model_cached("OpenMuQ/Other") is False


def test_pick_backend_prefers_onnx_when_torch_weights_missing(monkeypatch, tmp_path):
    """CUDA есть, весов нет, ONNX на месте -> onnx.

    Ровно этот случай ломал сборку: бэкенд выбирался по CUDA, а весов не было,
    и каждый /embed падал при живом ONNX рядом.
    """
    onnx = tmp_path / "audio.onnx"
    onnx.write_bytes(b"x")
    monkeypatch.setenv("EMBEDDER_ONNX", str(onnx))
    monkeypatch.setenv("HF_HOME", str(tmp_path / "empty-hf"))
    monkeypatch.delenv("EMBEDDER_BACKEND", raising=False)
    monkeypatch.setattr(server, "torch_model_cached", lambda *a, **k: False)
    assert server.pick_backend() == "onnx"


def test_pick_backend_keeps_torch_when_weights_present(monkeypatch, tmp_path):
    """CUDA есть и веса на месте -> torch: он в 20 раз быстрее."""
    onnx = tmp_path / "audio.onnx"
    onnx.write_bytes(b"x")
    monkeypatch.setenv("EMBEDDER_ONNX", str(onnx))
    monkeypatch.delenv("EMBEDDER_BACKEND", raising=False)
    monkeypatch.setattr(server, "torch_model_cached", lambda *a, **k: True)

    class FakeCuda:
        @staticmethod
        def is_available():
            return True

    import types

    fake = types.SimpleNamespace(cuda=FakeCuda())
    monkeypatch.setitem(__import__("sys").modules, "torch", fake)
    assert server.pick_backend() == "torch"


def test_muq_embedder_explains_missing_cache(monkeypatch):
    """Вместо «missing 1 required positional argument: 'config'» — внятный текст."""
    import types

    def boom(*a, **k):
        raise TypeError("MuQMuLan.__init__() missing 1 required positional argument: 'config'")

    monkeypatch.setitem(
        __import__("sys").modules,
        "muq",
        types.SimpleNamespace(MuQMuLan=types.SimpleNamespace(from_pretrained=boom)),
    )
    monkeypatch.setattr(server, "GPU_DIR", pathlib.Path("/nonexistent"), raising=False)
    m = server.MuqEmbedder("OpenMuQ/MuQ-MuLan-large", "cpu")
    with __import__("pytest").raises(RuntimeError) as ei:
        m.load()
    assert "нет в кэше HF" in str(ei.value)
    assert "EMBEDDER_BACKEND=onnx" in str(ei.value)



def test_gpu_dir_в_бандле_рядом_с_exe(tmp_path):
    """Хаб ставит torch в <установка>/embedder/.venv-gpu, а __file__ собранного
    эмбеддера лежит в embedder/_internal. Считать от __file__ — значит искать
    torch не там, где его положили, и молча оставаться на CPU."""
    app = tmp_path / "Mango Music"
    internal = app / "embedder" / "_internal"
    assert server.gpu_dir(True, app, internal) == app / ".venv-gpu"


def test_gpu_dir_в_дереве_рядом_с_server_py(tmp_path):
    """В дереве разработчика .venv-gpu лежит рядом с server.py, как и раньше."""
    here = tmp_path / "embedder"
    assert server.gpu_dir(False, tmp_path, here) == here / ".venv-gpu"
