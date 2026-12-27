import test from 'node:test'
import assert from 'node:assert/strict'
import { ytCoverFallbacks } from './hub.mjs'

test('ytCoverFallbacks: крупный кадр YouTube с фолбэком на hqdefault, чужие URL не трогает', () => {
  assert.deepEqual(ytCoverFallbacks('https://i.ytimg.com/vi/LrbsXCxWQFw/mqdefault.jpg'), [
    'https://i.ytimg.com/vi/LrbsXCxWQFw/maxresdefault.jpg',
    'https://i.ytimg.com/vi/LrbsXCxWQFw/hqdefault.jpg',
  ])
  assert.deepEqual(ytCoverFallbacks('https://i1.ytimg.com/vi_webp/abcdefghijk/hqdefault.webp'), [
    'https://i.ytimg.com/vi/abcdefghijk/maxresdefault.jpg',
    'https://i.ytimg.com/vi/abcdefghijk/hqdefault.jpg',
  ])
  assert.deepEqual(ytCoverFallbacks('https://avatars.yandex.net/get-music-content/1/2/400x400'), [])
  assert.deepEqual(ytCoverFallbacks('https://i.ytimg.com.evil.com/vi/abcdefghijk/mqdefault.jpg'), [])
})
