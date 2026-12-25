import test from 'node:test'
import assert from 'node:assert/strict'
import { ymTrackTitle } from './hub.mjs'
import { exactRelease } from './yt-query.mjs'

test('Coqueta: Yandex version distinguishes the sped-up recording from the original', () => {
  const artist = 'slxughter & Crazy Mano'
  const sped = { artist: 'slxughter, Crazy Mano', id: 'ym:123:45', title: ymTrackTitle('coqueta', 'Sped Up'), duration: 139 }
  const original = { ...sped, id: 'ym:456:78', title: ymTrackTitle('coqueta'), duration: 154 }
  assert.equal(exactRelease([original, sped], artist, 'Coqueta (Sped Up)'), sped)
  assert.equal(exactRelease([sped], artist, 'Coqueta'), undefined)
  assert.equal(ymTrackTitle('coqueta (Sped Up)', 'sped up'), sped.title)
})
