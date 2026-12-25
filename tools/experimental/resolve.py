"""Isolated lab worker. Return metadata to the parent over stdin/stdout only."""
import contextlib
import json
import runpy
import socket
import sys
from pathlib import Path


def resolve(video):
    if engine == 'fix':
        item = YouTube('https://www.youtube.com/watch?v=' + video, allow_oauth_cache=False)
        streams = [s for s in item.streams if s.itag in (140, 251)]
        details = item.vid_info['videoDetails']
        multi = any(s.includes_multiple_audio_tracks for s in streams)
        formats = [dict(code=s.itag, size=s._filesize, url=s.url,
                        language=s.audio_track_language_id_regionalized,
                        original=s.is_default_audio_track and (not multi or bool(s.audio_track_language_id_regionalized)))
                   for s in streams]
        return dict(id=details['videoId'], seconds=item.length, formats=formats)
    info = ydl.extract_info('https://www.youtube.com/watch?v=' + video, download=False)
    raw = info.get('formats') or []
    multi = any((f.get('format_id') or '').startswith(('140-', '251-')) for f in raw)
    formats = []
    for code in (140, 251):
        matches = [module['original_track'](raw, str(code))] if multi else [f for f in raw if f.get('format_id') == str(code)]
        for fmt in matches:
            if fmt and not fmt.get('has_drm'):
                formats.append(dict(code=code, size=fmt.get('filesize'), url=fmt.get('url'),
                                    language=fmt.get('language'), original=True))
    return dict(id=info['id'], seconds=info['duration'], formats=formats)


if __name__ == '__main__':
    engine = sys.argv[1]
    socket.setdefaulttimeout(4)
    with contextlib.redirect_stdout(sys.stderr):
        if engine == 'fix':
            sys.path.insert(0, sys.argv[2])
            from pytubefix import YouTube
        else:
            module = runpy.run_path(str(Path(__file__).resolve().parents[1] / 'yt-extract-webm.py'))
            ydl = module['base'].ydl
            ydl.params['cachedir'] = False
        for line in sys.stdin:
            try:
                result = resolve(line.strip())
            except Exception as exc:
                result = {'error': type(exc).__name__}
            print(json.dumps(result), file=sys.__stdout__, flush=True)
