import runpy
import unittest
from pathlib import Path
from unittest.mock import patch

module = runpy.run_path(str(Path(__file__).with_name('yt-extract-webm.py')))


def track(code, lang, note):
    return dict(format_id=code, language=lang, format_note=note, ext='webm' if code.startswith('251') else 'm4a',
                url='https://cdn.invalid/' + code, filesize=65536, vcodec='none', protocol='https')


class Original(unittest.TestCase):
    def extract(self, *formats):
        info = dict(formats[-1], id='3JZ_D3ELwOQ', formats=formats)
        with patch.object(module['base'].ydl, 'extract_info', return_value=info):
            return module['handle']({'id': info['id'], 'webm': True})

    def test_original_not_default(self):
        got = self.extract(track('140-2','en','English original, medium'),
                           track('251-7','en','English original (default), medium'),
                           track('251-8','ru','Russian (default), medium'),
                           track('140-9','ru','Russian (default), medium'))
        self.assertTrue(got['url'].endswith('/140-2'))
        self.assertEqual(got['webm']['format'], '251-7')
        self.assertEqual(got['webm']['language'], 'en')

    def test_ambiguous_or_wrong_language(self):
        en = track('251-1','en','English original, medium')
        for options in [[track('251-2','ru','Russian (default)')], [en,en], [track('251-3','ru','Russian original')]]:
            got = self.extract(*options,track('140-0','en','English original'))
            self.assertNotIn('webm',got)

    def test_single(self):
        got = self.extract(track('251','en','medium'),track('140','en','medium'))
        self.assertEqual(got['webm']['format'],'251')

    def test_no_original(self):
        self.assertFalse(self.extract(track('140-1','ru','Russian (default)'))['ok'])


if __name__ == '__main__':
    unittest.main()
