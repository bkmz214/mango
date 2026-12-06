# Долгоживущий экстрактор ссылок YouTube.
#
# Зачем. Каждый вызов `python -m yt_dlp` — это ~0.9 с на старт интерпретатора и
# импорт, плюс заново скачиваемый player JS. Замер 2026-12-05 на одном и том же
# ролике: CLI 3.5-4.4 с, этот процесс после первого запроса — 1.3-1.6 с.
# Именно эти секунды человек слушает тишину перед первым звуком.
#
# Протокол: по строке JSON на запрос в stdin, по строке JSON на ответ в stdout.
#   {"id": "..."}                  — ссылка на конкретный ролик
#   {"artist": "...", "title": "..."} — поиск и ссылка
#   {"quit": true}                 — выход
import sys
import json
import time

import yt_dlp

OPTS = {
    'quiet': True,
    'no_warnings': True,
    'noplaylist': True,
    'format': 'bestaudio[ext=m4a]/bestaudio',
}

ydl = yt_dlp.YoutubeDL(OPTS)

# Для поиска нужен плоский режим: с extract_flat=False yt-dlp тянет полную
# информацию о каждом кандидате и поиск занимает 6.5-9 с вместо ~2 с.
FLAT = dict(OPTS, extract_flat='in_playlist')
ydl_flat = yt_dlp.YoutubeDL(FLAT)

def emit(obj):
    # Windows отдаёт stdout в cp1251, а в названиях роликов бывают эмодзи —
    # без этой строки ответ падал с UnicodeEncodeError и трек молча терялся.
    data = json.dumps(obj, ensure_ascii=False)
    try:
        sys.stdout.write(data + '\n')
    except UnicodeEncodeError:
        sys.stdout.write(json.dumps(obj, ensure_ascii=True) + '\n')
    sys.stdout.flush()


def handle(req):
    t0 = time.time()
    mode = req.get('mode') or ('url' if req.get('id') else 'search')

    # Поиск кандидатов: отдаём весь список, выбор делает hub (там правила
    # ранжирования и кэш мёртвых роликов). Иначе 8 кандидатов отдаются за
    # один процесс вместо одного CLI-вызова на каждую попытку.
    if mode == 'search':
        artist = (req.get('artist') or '').strip()
        title = (req.get('title') or '').strip()
        # q — готовый запрос от хаба: он перебирает варианты (tools/yt-query.mjs),
        # потому что «A, B — трек» целиком ytsearch не находит.
        q = (req.get('q') or '').strip() or (artist + ' ' + title).strip()
        if not q:
            return {'ok': False, 'error': 'нет title'}
        n = int(req.get('n') or 8)
        try:
            info = ydl_flat.extract_info('ytsearch%d:%s' % (n, q), download=False)
            entries = info.get('entries') or [] if info else []
            rows = []
            for e in entries:
                if not e or not e.get('id'):
                    continue
                rows.append({
                    'id': e.get('id'),
                    'duration': e.get('duration'),
                    'title': e.get('title') or '',
                    'channel': e.get('channel') or e.get('uploader') or '',
                })
            return {'ok': True, 'candidates': rows, 'ms': int((time.time() - t0) * 1000)}
        except Exception as e:  # noqa: BLE001
            return {'ok': False, 'error': str(e)[:200], 'ms': int((time.time() - t0) * 1000)}

    if req.get('id'):
        target = 'https://www.youtube.com/watch?v=' + req['id']
    else:
        artist = (req.get('artist') or '').strip()
        title = (req.get('title') or '').strip()
        if not title:
            return {'ok': False, 'error': 'нет ни id, ни title'}
        target = 'ytsearch1:' + ((artist + ' ' + title).strip())
    try:
        info = ydl.extract_info(target, download=False)
        if info and 'entries' in info:
            info = info['entries'][0] if info['entries'] else None
        if not info or not info.get('url'):
            return {'ok': False, 'error': 'пусто', 'ms': int((time.time() - t0) * 1000)}
        return {
            'ok': True,
            'id': info.get('id'),
            'url': info['url'],
            'ext': info.get('ext'),
            'duration': info.get('duration'),
            'title': info.get('title'),
            'channel': info.get('channel'),
            'ms': int((time.time() - t0) * 1000),
        }
    except Exception as e:  # noqa: BLE001 — любой сбой yt_dlp отдаём как есть
        return {'ok': False, 'error': str(e)[:200], 'ms': int((time.time() - t0) * 1000)}


def main():
    emit({'ready': True, 'pid': None})
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            req = json.loads(line)
        except Exception:
            continue
        if req.get('quit'):
            break
        emit(handle(req))


if __name__ == '__main__':
    main()
