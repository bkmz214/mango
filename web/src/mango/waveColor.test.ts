it('keeps small cyan highlights on dark artwork', () => {
  const pixels = new Uint8ClampedArray(400)
  for (let i = 0; i < 400; i += 4) pixels.set([8,8,9,255], i)
  pixels.set([24,160,180,255])
  expect(waveColor(pixels)?.line).toBe('rgb(66 231 255)')
})

import { expect, it } from 'vitest'
import { waveColor } from './waveColor'

it('leaves the normal wave for an empty cover', () => {
  expect(waveColor(new Uint8ClampedArray([255, 0, 0, 0]))).toBeNull()
})

it('keeps black and white artwork neutral', () => {
  expect(waveColor(new Uint8ClampedArray([0, 0, 0, 255, 250, 250, 250, 255]))?.line).toBe('#e2e2e2')
})

it('picks the dominant colour through black borders and a contrasting detail', () => {
  const pixels = new Uint8ClampedArray([0,0,0,255, 0,0,180,255, 0,0,190,255, 255,0,0,255])
  expect(waveColor(pixels)?.line).toBe('rgb(66 66 255)')
})
