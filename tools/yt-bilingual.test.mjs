import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { pickBest, loadResolveCache, RESOLVE_VERSION } from './yt-resolve.mjs'

const artist = 'DJ ZUP RAIii', title = 'растворение (dissolving)'
const other = { id: 'nwUqePawMXs', title: 'Растворение / Dissolving · Cinematic Accordion & Golden Dust Ambient | Breathing Universe Music', duration: 259 }
const original = { id: 'o_iccXVV-s4', title: 'РaCтBoPeNиE by ɖʝ ʐʊք ʀǟɨɨɨ', channel: '_DJ ZUP RAIii_', duration: 100 }
test('двуязычное название не оправдывает чужую композицию', () => {
  assert.equal(pickBest([other], artist, title), null)
})
test('смешанная кириллица в названии на канале артиста, без замены на slowed', () => {
  assert.equal(pickBest([other, original], artist, title)?.id, original.id)
  assert.equal(pickBest([{...original, channel:'Unknown'}], artist, title), null)
  assert.equal(pickBest([{...original, title: original.title + ' - slowed'}], artist, title), null)
  assert.equal(pickBest([{...original, title: 'РaCтBoPeNиE другой трек'}], artist, title), null)
})
test('старое ошибочное совпадение не возвращается из кэша', t => {
  const dir = mkdtempSync(join(tmpdir(), 'mango-bilingual-'))
  t.after(() => rmSync(dir, {recursive:true,force:true}))
  const file = join(dir, 'map.json'), key = `${artist}|${title}`.toLowerCase()
  const row = {...other, at:Date.now(), v:RESOLVE_VERSION, artistCheck:1, versionCheck:2}
  writeFileSync(file, JSON.stringify({[key]:row, 'band|song':{...row,title:'Song'}}))
  const cache = loadResolveCache(file)
  assert.equal(cache[key], undefined)
  assert.equal(cache['band|song'].title, 'Song')
})
