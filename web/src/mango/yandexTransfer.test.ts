import { beforeEach, expect, it, vi } from 'vitest'
import { hubCall, createPlaylist } from '../api'
import { previewYandex, transferYandex, localYandexIndex } from './yandexTransfer'
vi.mock('../api',()=>({hubCall:vi.fn(),createPlaylist:vi.fn()}))
const preview = {sourceId:'ym:a:1',title:'Songs',count:1501,tracks:Array.from({length:1501},(_,i)=>({id:String(i+1),title:'Test',artist:'A'}))}
beforeEach(()=>{
  vi.resetAllMocks()
  vi.mocked(hubCall).mockImplementation(async path=>JSON.stringify(path==='/ym-import-preview'?preview:path==='/catalog-playlists'?{playlists:[{id:'main',ymSource:preview.sourceId}]}:{ok:true,jobId:'test'}))
  vi.mocked(createPlaylist).mockResolvedValue({playlist:{id:'copy'}} as any)
})
it('updates the original online without downloading or creating another playlist',async()=>{
  const p=await previewYandex('url')
  expect(p.existingId).toBe('main')
  await transferYandex('url',p,'online',false)
  expect(createPlaylist).not.toHaveBeenCalled()
  expect(hubCall).toHaveBeenCalledTimes(3)
  expect(JSON.parse(vi.mocked(hubCall).mock.calls[2][1]!)).toMatchObject({id:'main',tracks:preview.tracks})
})
it('keeps the original first N positions, including missing entries',async()=>{
  const p={...preview,count:2,tracks:preview.tracks.slice(0,2),missing:[2]}
  await transferYandex('url',p,'download',false,2)
  expect(JSON.parse(vi.mocked(hubCall).mock.calls[1][1]!)).toMatchObject({limit:2,trackIds:['1',null]})
  await expect(transferYandex('url',{...p,missing:[1]},'download',false,1)).rejects.toThrow(/нет доступных/i)
})

it('copies all entries but queues only the chosen prefix',async()=>{
  await transferYandex('url',{...preview,existingId:'main'},'download',true,2)
  const calls=vi.mocked(hubCall).mock.calls
  expect(JSON.parse(calls[0][1]!)).toMatchObject({id:'copy',copy:true})
  expect(JSON.parse(calls[1][1]!)).toMatchObject({playlistId:'copy',limit:2,trackIds:['1','2']})
})
it('queues the full 1501-track playlist without truncation',async()=>{
  await transferYandex('url',preview,'download',false,1501)
  const sent=JSON.parse(vi.mocked(hubCall).mock.calls[1][1]!)
  expect(sent.trackIds).toEqual(preview.tracks.map(t=>t.id))
})
it('rejects empty lists, partial responses, invalid limits and limits above the actual size before writing',async()=>{
  for(const n of [0,-1,1.5,NaN,1502,undefined]) await expect(transferYandex('url',preview,'download',false,n)).rejects.toThrow()
  for(const count of [0,1,2]) await expect(transferYandex('url',{...preview,count,tracks:preview.tracks.slice(0,Math.min(1,count))},'download',false,2)).rejects.toThrow()
  expect(createPlaylist).not.toHaveBeenCalled(); expect(hubCall).not.toHaveBeenCalled()
})
it('links downloaded tracks by exact Yandex id rather than title',()=>{
  const index=localYandexIndex([{id:'local',title:'same',path:'music/same [ym-42].mp3'}])
  expect(index.get('42')).toBe('local'); expect(index.has('4')).toBe(false)
})
