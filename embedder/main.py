"""Точка входа сервиса эмбеддингов: `python main.py` или собранный exe.

Зачем отдельный файл: `server.py` — это приложение FastAPI, его запускает
uvicorn снаружи (`uvicorn server:app`). В собранном PyInstaller exe снаружи
никого нет, поэтому нужен скрипт, который сам поднимает сервер.

Порт берётся из EMBEDDER_PORT (по умолчанию 8090) — так проверка сборки
может поднять сервис рядом с рабочим, не трогая его.
"""

from __future__ import annotations

import os
import sys

# В собранном exe stdout — консольная кодировка Windows (cp866/cp1251), и русские
# сообщения в логе превращаются в мусор. Пишем UTF-8: лог читает и человек, и хаб.
for _stream in (sys.stdout, sys.stderr):
    try:
        _stream.reconfigure(encoding="utf-8", errors="replace")
    except Exception:  # noqa: BLE001 — старый Python или подменённый поток
        pass

from server import app  # noqa: E402


def main() -> None:
    import uvicorn

    port = int(os.environ.get("EMBEDDER_PORT", "8090"))
    # reload и workers здесь не нужны: один процесс, модель грузится один раз.
    uvicorn.run(app, host="127.0.0.1", port=port, log_level=os.environ.get("EMBEDDER_LOG", "info"))


if __name__ == "__main__":
    main()
