import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { publishTagged, savedArtwork } from './import-art.mjs'

test('saved artwork only for indexed import, never arbitrary paths', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'mango-art-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  const data = Buffer.from('ffd8ff000000000000000000','hex')
  fs.writeFileSync(path.join(dir,'Песня-cover.jpg'),data)
  const id = 'A'.repeat(22)
  const songs = [{id,path:'Import/Песня.mp3'}]
  assert.deepEqual(savedArtwork(dir,songs,id),data)
  assert.equal(savedArtwork(dir,songs,'../Песня'),null)
  assert.equal(savedArtwork(dir,[{id,path:'Other/Песня.mp3'}],id),null)
  assert.equal(savedArtwork(dir,[{id,path:'Import/../Песня.mp3'}],id),null)
})

for (const success of [true,false]) test(`publish only after cover processing: ${success}`, async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'mango-art-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  const tagged = path.join(dir,'temp.mp3'), final = path.join(dir,'song.mp3'), cover = path.join(dir,'temp.jpg')
  fs.writeFileSync(tagged,'audio')
  fs.writeFileSync(cover,'image')
  await publishTagged(tagged,final,cover,async()=>{
    assert.equal(fs.existsSync(final),false)
    if (success) fs.writeFileSync(tagged,'with art')
    return success
  })
  assert.equal(fs.readFileSync(final,'utf8'),success?'with art':'audio')
  assert.equal(fs.existsSync(path.join(dir,'song-cover.jpg')),!success)
  assert.equal(fs.existsSync(cover),false)
  assert.equal(fs.existsSync(tagged),false)
})
