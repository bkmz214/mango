import test from 'node:test'
import assert from 'node:assert/strict'
import { ytCacheKey } from './cache-lru.mjs'
import { pickBest } from './yt-resolve.mjs'

test('длинный список артистов не объединяет оригинал и slowed в один файл', () => {
  const artist = 'Scythermane, NXGHT! & MC Fabinho da Osk'
  assert.notEqual(ytCacheKey(artist, 'NUNCA MUDA?'), ytCacheKey(artist, 'NUNCA MUDA? (Slowed)'))
})

test('сложный суффикс эффектов не скрывает замедление', () => {
  const edit = {id:'-z_XA3Evjzs', duration:183, title:'Bye Bitch!-INTERWORLD (Slowed+Reverb+Echo)', channel:'Kes-Edit Songs'}
  assert.ok(!pickBest([edit], 'INTERWORLD', 'bye bitch!'))
})
