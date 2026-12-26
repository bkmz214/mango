"""Optional entry point for Hubs requesting both audio URLs in one lookup."""
from importlib.util import module_from_spec, spec_from_file_location
from pathlib import Path
from urllib.parse import parse_qs, urlsplit
import time
import re

# Embedded Python on Windows excludes the script directory from sys.path.
spec = spec_from_file_location('yt_extract', Path(__file__).with_name('yt-extract.py'))
base = module_from_spec(spec)
spec.loader.exec_module(base)
original = base.handle


def original_track(formats, code):
    matches = [f for f in formats if re.fullmatch(code + r'-\d+', f.get('format_id') or '')
               and f.get('language') and re.search(r'\boriginal\b', f.get('format_note') or '', re.I)
               and f.get('vcodec') == 'none' and not f.get('has_drm')
               and (f.get('url') or '').startswith('https://')]
    return matches[0] if len(matches) == 1 else None


def handle(req):
    video = req.get('id')
    if not video or not req.get('webm'):
        return original(req)
    start = time.monotonic()
    try:
        info = base.ydl_for(req.get('client')).extract_info('https://www.youtube.com/watch?v=' + video, download=False)
        if not info or info.get('id') != video or not info.get('url'):
            return {'ok': False, 'error': 'нет точного ролика'}
        result = {key: info.get(key) for key in ('id', 'url', 'ext', 'duration', 'categories')}
        client_headers = dict(info.get('http_headers') or {})
        result.update(ok=True, ms=int((time.monotonic() - start) * 1000))
        result['http_headers'] = client_headers
        formats = info.get('formats') or []
        multi = any(re.fullmatch(r'(140|251)-\d+', f.get('format_id') or '') for f in formats)
        if multi:
            primary = original_track(formats, '140')
            if not primary or primary.get('ext') != 'm4a':
                return {'ok': False, 'error': 'не определена исходная дорожка', 'noOriginal': True}
            result.update(url=primary['url'], ext='m4a', multi=True, audioFormat=primary['format_id'])
            client_headers.update(primary.get('http_headers') or {})
            result['http_headers'] = client_headers
            reserve = original_track(formats, '251')
            formats = [reserve] if reserve and reserve['language'] == primary['language'] else []
        for fmt in formats:
            url = fmt.get('url') or ''
            if ((multi or fmt.get('format_id') == '251') and fmt.get('ext') == 'webm'
                    and fmt.get('filesize') and url.startswith('https://')):
                result['webm'] = {'id': video, 'format': fmt['format_id'], 'url': url, 'size': fmt['filesize'],
                                  'original': multi, 'language': fmt.get('language'),
                                  'headers': {**client_headers, **(fmt.get('http_headers') or {})},
                                  'modified': parse_qs(urlsplit(url).query).get('lmt', [''])[0]}
                break
        return result
    except Exception as e:
        # Отдаём текст («HTTP Error 403: Forbidden»), чтобы хаб узнал 403 и сменил клиента.
        return {'ok': False, 'error': (str(e) or 'ошибка извлечения YouTube')[:200]}


if __name__ == '__main__':
    base.handle = handle
    base.main()
