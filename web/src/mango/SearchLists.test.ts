import { expect, it } from 'vitest'
import { mosaicCovers } from './CollectionMosaic'

it('fills mosaics with distinct covers instead of emptying the square', () => {
  expect(mosaicCovers(['same','same','second','second','third','fourth'])).toEqual(['same','second','third','fourth'])
  expect(mosaicCovers(['one','one','two'])).toEqual(['one','two','one','two'])
  expect(mosaicCovers(['','one','one'])).toEqual(['','one','','one'])
  expect(mosaicCovers(['one','','','two','three'])).toEqual(['one','','','two'])
  expect(mosaicCovers(['one','d41d8cd98f00b204e9800998ecf8427e','two','three'])).toEqual(['one','','two','three'])
})
