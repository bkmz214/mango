import test from 'node:test'
import assert from 'node:assert/strict'
import { collectionTrusted } from './playlist-taste.mjs'

test('плейлист не становится осью вкуса по нескольким процентам покрытия', () => {
  const evidence = 12
  assert.equal(collectionTrusted({ matched: 37, total: 1334 }, evidence), false)
  assert.equal(collectionTrusted({ matched: 200, total: 1334 }, evidence), true)
  assert.equal(collectionTrusted({ matched: 20, total: 60 }, 5), true)
  assert.equal(collectionTrusted({ matched: 3, total: 20 }, 5), false)
})
