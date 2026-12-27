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
import re

import yt_dlp

# Windows: stdout в этом процессе — cp1251 (локаль), а node читает его как UTF-8.
# Кириллица в cp1251 КОДИРУЕТСЯ без ошибки, поэтому прежний фолбэк на ensure_ascii
# не срабатывал, и каждая русская буква приезжала в node символом-заменой U+FFFD:
# «Когда ты улыбаешься» → «����� �� ����������». Следствие — русские треки не
# совпадали по названию НИКОГДА и отдавали 504 «не нашлось» (замер 2026-12-12:
# 100% кириллических заголовков из поиска были испорчены, а поиск по латинице
# работал). Поэтому потоки переключаем на UTF-8 явно, до первого запроса.
for _stream in (sys.stdout, sys.stdin, sys.stderr):
    try:
        _stream.reconfigure(encoding='utf-8')
    except (AttributeError, ValueError):  # старый Python или уже перенастроен
        pass

def _node_js_runtimes():
    """node.exe для yt-dlp: в установке его может не быть на PATH процесса."""
    import os
    import shutil
    cand = os.environ.get('YT_NODE_BIN') or os.environ.get('MANGO_NODE_BIN') or shutil.which('node')
    if not cand:
        for p in (r'C:\Program Files\nodejs\node.exe', os.path.join(os.path.dirname(sys.executable), 'node.exe')):
            if os.path.exists(p):
                cand = p
                break
    return {'node': {'path': cand}} if cand else {}


OPTS = {
    'quiet': True,
    'no_warnings': True,
    'noplaylist': True,
    'format': 'bestaudio[ext=m4a]/bestaudio',
    'js_runtimes': _node_js_runtimes(),
}

ydl = yt_dlp.YoutubeDL(OPTS)
_ydls_by_client = {'': ydl}


def ydl_for(client=None):
    """Отдельный YoutubeDL на player_client (visionos, mweb, tv), кэш в демоне."""
    c = str(client or '').strip().lower()
    if not c or not re.fullmatch(r'[a-z0-9_]{1,40}', c):
        return ydl
    if c not in _ydls_by_client:
        opts = dict(OPTS, extractor_args={'youtube': {'player_client': [c]}})
        _ydls_by_client[c] = yt_dlp.YoutubeDL(opts)
    return _ydls_by_client[c]

# Для поиска нужен плоский режим: с extract_flat=False yt-dlp тянет полную
# информацию о каждом кандидате и поиск занимает 6.5-9 с вместо ~2 с.
FLAT = dict(OPTS, extract_flat='in_playlist')
ydl_flat = yt_dlp.YoutubeDL(FLAT)

# YouTube Music: поиск по каталогу. Отдельный путь, потому что каталог знает
# артистов списком и находит то, чего нет в выдаче по видео. Замер 2026-12-06:
# каталог отвечает за ~0.6 с против ~2.0 с у каскада по видео.
#
# Пакет необязателен. Если его нет (старая сборка, чужая машина), режим честно
# отвечает ok:false, и хаб молча уходит на обычный поиск — воспроизведение
# не ломается.
YTM = None


def ytm_client():
    global YTM
    if YTM is None:
        from ytmusicapi import YTMusic  # импорт здесь: без пакета модуль работает
        YTM = YTMusic()
    return YTM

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
    if mode == 'ytm':
        artist = (req.get('artist') or '').strip()
        title = (req.get('title') or '').strip()
        if not (artist or title):
            return {'ok': False, 'error': 'нет artist/title'}
        n = int(req.get('n') or 8)
        try:
            res = ytm_client().search((artist + ' ' + title).strip(), filter='songs', limit=n)
            rows = []
            for it in res or []:
                if not it.get('videoId'):
                    continue
                arts = [a.get('name') if isinstance(a, dict) else str(a)
                        for a in (it.get('artists') or [])]
                rows.append({
                    'id': it.get('videoId'),
                    'duration': it.get('duration_seconds'),
                    'title': it.get('title') or '',
                    # Канал в ответе каталога — список артистов. Склеиваем в
                    # строку: правила выбора (yt-resolve.mjs) работают со
                    # строкой и одинаково судят оба источника.
                    'channel': ', '.join([a for a in arts if a]),
                })
            return {'ok': True, 'candidates': rows, 'ms': int((time.time() - t0) * 1000)}
        except Exception as e:  # noqa: BLE001 — нет пакета или сеть: это не смертельно
            return {'ok': False, 'error': str(e)[:200], 'ms': int((time.time() - t0) * 1000)}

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
        info = ydl_for(req.get('client')).extract_info(target, download=False)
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
            # Категории нужны выбору ролика: не-Music — это чаще всего не песня,
            # а геймплей или разбор (замер 2026-12-11: 2 из 10 запросов).
            # Отдаём бесплатно: полное извлечение уже произошло.
            'categories': info.get('categories') or [],
            'http_headers': info.get('http_headers') or {},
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
