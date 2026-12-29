import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

test('public UUID import reads metadata without login and private lists still require it', t => {
  const dir = mkdtempSync(join(tmpdir(), 'mango-public-import-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  execFileSync(process.execPath, ['--input-type=module', '-e', `
    import assert from 'node:assert/strict';
    import { ymAuthState, ymPlaylistTracks } from ${JSON.stringify(new URL('./hub.mjs', import.meta.url).href)};
    const uuid = '12345678-1234-1234-1234-123456789abc';
    const link = 'https://music.yandex.ru/playlists/' + uuid + '?utm_source=test';
    const track = id => ({ id, title: 'Demo ' + id, artists: [{ name: 'Fixture' }], durationMs: 120000, version: 'Slowed' });
    const urls = [];
    globalThis.fetch = async (resource, init) => {
      const url = new URL(resource);
      urls.push(url.pathname);
      assert.equal(url.origin, 'https://api.music.yandex.net');
      assert.equal(new Headers(init.headers).has('authorization'), false);
      if (url.pathname === '/playlist/' + uuid) return Response.json({ result: {
        playlistUuid: uuid, title:'Fixture', tracks:[{track:track(1)},{id:2}], trackCount:2
      } });
      if (url.pathname === '/tracks' && init.body.get('track-ids') === '2') return Response.json({ result:[track(2)] });
      throw Error('Unexpected network request');
    };
    const p = await ymPlaylistTracks(link);
    assert.deepEqual(p.tracks.map(x => [x.id, x.title]), [['1','Demo 1 (Slowed)'],['2','Demo 2 (Slowed)']]);
    assert.equal(p.sourceId, 'ym:' + uuid);
    assert.equal(ymAuthState('fixture').state, 'unknown');
    await assert.rejects(ymPlaylistTracks('https://music.yandex.ru/users/1/playlists/3'), /нужен вход/);
    assert.deepEqual(urls, ['/playlist/' + uuid, '/tracks']);
    const { writeFileSync } = await import('node:fs');
    writeFileSync(process.env.MANGO_YM_TOKEN, JSON.stringify({ token: 'fixture' }));
    const anonymousFetch = globalThis.fetch;
    globalThis.fetch = (resource, init) => {
      if (new Headers(init.headers).has('authorization')) {
        assert.equal(new URL(resource).pathname, '/playlist/' + uuid);
        return Promise.resolve(new Response(null, { status: 401 }));
      }
      return anonymousFetch(resource, init);
    };
    assert.deepEqual((await ymPlaylistTracks(link)).tracks, p.tracks);
    assert.equal(ymAuthState().state, 'expired');
  `], { cwd: dir, env: { ...process.env, MANGO_DATA_DIR: dir, MANGO_YM_TOKEN: join(dir, 'absent.json') }, timeout: 10000 })
})
