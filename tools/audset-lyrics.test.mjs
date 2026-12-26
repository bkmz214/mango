import test from 'node:test'
import assert from 'node:assert/strict'
import { parseAudsetLyrics, toLrc, scoreAudsetTrack, fetchAudsetLyrics } from './audset-lyrics.mjs'

const LYRICS = 'Глянь на меня.\nЯ красный флаг.\nТы подписал себе контракт'
const html = `<section id="track-lyrics" class="lyrics-panel"><div class="lyrics-card"><div id="lyrics-copy-758849" class="collapsed lyrics-copy"><p class="plain-lyrics" data-v-3fafa1e0>Глянь на меня.\nЯ красный флаг.\nТы подписал себе контракт &amp; &laquo;ад&raquo;.</p></div></div></section>`

test('parseAudsetLyrics достаёт полный текст из .plain-lyrics с переводами строк и декодирует entities', () => {
  const out = parseAudsetLyrics(html)
  assert.ok(out.startsWith(LYRICS))
  assert.ok(out.includes('& «ад»'))
  assert.equal(parseAudsetLyrics('<html><p>нет блока</p></html>'), '')
})

test('toLrc форматирует { time, end, text } в LRC с сотыми секунды и пропускает пустые строки', () => {
  assert.equal(toLrc([{ time: 16.48, text: 'Глянь на меня.' }, { time: 75.05, text: 'Припев' }, { time: 80, text: '' }]), '[00:16.48]Глянь на меня.\n[01:15.05]Припев')
})

test('scoreAudsetTrack: совпадение по названию и артисту, чужой артист, slowed и strictTitle против оригинала отклоняются', () => {
  const item = { id: 758849, title: 'NO REPLY (красный флаг) [Remix]', duration: 154, artists: [{ name: 'Sei Lean' }, { name: 'sonnaya.x' }] }
  const sc = scoreAudsetTrack(item, { artist: 'Sei Lean, sonnaya.x, NTPV, Phonk King', title: item.title, duration: 154, strictTitle: true })
  assert.ok(sc > 100)
  assert.equal(scoreAudsetTrack(item, { artist: 'Чужой Исполнитель', title: item.title, duration: 154 }), 0)
  assert.equal(scoreAudsetTrack({ ...item, title: 'NO REPLY (красный флаг) [Remix] (Slowed)' }, { artist: 'Sei Lean', title: item.title, duration: 154 }), 0)
  assert.equal(scoreAudsetTrack({ ...item, title: 'Снег' }, { artist: 'Sei Lean', title: 'Снег (Hardstyle)', strictTitle: true }), 0)
  assert.ok(scoreAudsetTrack(item, { artist: 'sonnaya.x', title: item.title, duration: 154 }) > 0)
})

test('fetchAudsetLyrics возвращает plain и synced из /lyrics, отвергает чужой трек в результатах поиска', async () => {
  const calls = []
  const fakeFetch = async (url) => {
    calls.push(String(url))
    if (String(url).includes('/api/v1/search')) {
      return { ok: true, json: async () => ({ data: [
        { id: 677830, title: 'NO REPLY', duration: 180, artists: [{ name: 'Someone Else' }] },
        { id: 758849, title: 'NO REPLY (красный флаг) [Remix]', duration: 154, artists: [{ name: 'Sei Lean' }, { name: 'sonnaya.x' }] },
      ] }) }
    }
    return { ok: true, json: async () => ({ id: 758849, lyrics: 'Глянь на меня.\nЯ красный флаг.', synchronized_lyrics: [{ time: 16.48, end: 17.57, text: 'Глянь на меня.' }, { time: 17.57, end: 19.24, text: 'Я красный флаг.' }] }) }
  }
  const out = await fetchAudsetLyrics({ artist: 'Sei Lean', title: 'NO REPLY (красный флаг) [Remix]', duration: 154, strictTitle: true }, { fetch: fakeFetch })
  assert.equal(out.plain, 'Глянь на меня.\nЯ красный флаг.')
  assert.equal(out.synced, '[00:16.48]Глянь на меня.\n[00:17.57]Я красный флаг.')
  assert.equal(calls.filter(u => u.endsWith('/api/v1/tracks/758849/lyrics')).length, 1)

  const empty = await fetchAudsetLyrics({ artist: 'Unknown Nobody', title: 'Unknown Song XYZ' }, { fetch: async () => ({ ok: true, json: async () => ({ data: [] }) }) })
  assert.deepEqual(empty, { plain: '', synced: '' })
})
