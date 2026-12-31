import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { syncYandexPlaylists, readStore } from './catalog-playlists.mjs'

test('syncYandexPlaylists обновляет импортированный плейлист, добавляет и убирает авто-плейлисты', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mango-playlist-sync-'))
  const file = path.join(dir, 'catalog-playlists.json')
  try {
    fs.writeFileSync(file, JSON.stringify({
      playlists: [
        { id: 'mine', name: 'муз', ymSource: 'ym:u:1', tracks: [
          { id: 'ym:1', artist: 'Old', title: 'Old Song', duration: 100 },
          { id: 'ym:2', artist: 'Keep', title: 'Keep Song', duration: 120 },
        ], order: ['ym:2', 'ym:1'] },
        { id: 'ymauto-old', name: 'Удалённый', ymSource: 'ym:u:9', auto: true, tracks: [{ id: 'ym:9', artist: 'Gone', title: 'Gone', duration: 90 }] },
        { id: 'own', name: 'Свой без Яндекса', tracks: [{ id: 'cat:5', artist: 'Local', title: 'Local', duration: 80 }] },
      ],
    }))
    const lists = [
      { sourceId: 'ym:u:1', name: 'муз', tracks: [
        { id: '2', artist: 'Keep', title: 'Keep Song', duration: 120 },
        { id: '3', artist: 'New', title: 'New Song', duration: 140 },
      ] },
      { sourceId: 'ym:u:2', name: 'Для тренировок', tracks: [
        { id: '4', artist: 'Sport', title: 'Run', duration: 150 },
      ] },
      { sourceId: 'ym:u:3', name: 'Пустой', tracks: [] },
    ]
    const result = syncYandexPlaylists(lists, file)
    assert.equal(result.updated, 2)
    assert.equal(result.removed, 1)
    assert.equal(result.added, 1)
    const store = readStore(file)
    const mine = store.playlists.find((p) => p.id === 'mine')
    assert.deepEqual(mine.tracks.map((t) => t.id), ['ym:2', 'ym:3'])
    assert.deepEqual(mine.order, ['ym:2'])
    assert.equal(mine.name, 'муз')
    const auto = store.playlists.find((p) => p.ymSource === 'ym:u:2')
    assert.ok(auto?.auto)
    assert.equal(auto.tracks[0].title, 'Run')
    assert.equal(store.playlists.some((p) => p.ymSource === 'ym:u:9'), false)
    assert.ok(store.playlists.find((p) => p.id === 'own'))
    assert.equal(store.playlists.some((p) => p.ymSource === 'ym:u:3'), false)
    const again = syncYandexPlaylists(lists, file)
    assert.equal(again.changed, false)
    assert.equal(again.updated, 0)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('syncYandexPlaylists убирает дубли треков из плейлиста Яндекса', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mango-playlist-sync-dup-'))
  const file = path.join(dir, 'catalog-playlists.json')
  try {
    const lists = [{ sourceId: 'ym:u:5', name: 'муз', tracks: [
      { id: '10', artist: 'A', title: 'One', duration: 100 },
      { id: '11', artist: 'B', title: 'Two', duration: 90 },
      { id: '10', artist: 'A', title: 'One', duration: 100 },
    ] }]
    const first = syncYandexPlaylists(lists, file)
    assert.equal(first.added, 1)
    const pl = readStore(file).playlists.find((p) => p.ymSource === 'ym:u:5')
    assert.deepEqual(pl.tracks.map((t) => t.id), ['ym:10', 'ym:11'])
    const again = syncYandexPlaylists(lists, file)
    assert.equal(again.changed, false)
    assert.equal(again.updated, 0)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
