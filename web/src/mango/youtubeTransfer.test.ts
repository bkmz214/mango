import {expect,it,vi} from 'vitest'
import {matchRows,commitRows,candidates} from './youtubeTransfer'
it('normalizes real search IDs exactly once',async()=>{
  vi.mocked(api.hubSearch).mockResolvedValue(['123','itunes:44','cat:5','ym:11'].map(id=>({id,title:'Title',artist:'Artist'})))
  expect((await candidates('Title')).map(t=>t.id)).toEqual(['cat:123','cat:itunes:44','cat:5','cat:ym:11'])
})
import * as api from '../api'
vi.mock('../api',()=>({hubSearch:vi.fn(),hubSearchYT:vi.fn(async()=>[]),hubSearchSC:vi.fn(async()=>[]),createPlaylist:vi.fn(),playlistSongs:vi.fn(),hubCall:vi.fn(async()=>'{"ok":true}')}))

it('keeps incomplete credits and alternate spellings in aGzCF5rNj4U as reviewable suggestions',async()=>{
  const labels=['Speed Songs – Lida & Tenderlybae','Type London','Heavym… (Sped Up + …)','PureSnow – I WANNA BE HONEST (Official Music Video)','addiction – LONOWN','the kill 2','truth yandere^^ (Sped Up)']
  const rows=labels.map((label,index)=>({label,index,seconds:[0,118,210,283,416,610,722][index]}))
  vi.mocked(api.hubSearch).mockResolvedValue([])
  vi.mocked(api.hubSearchYT).mockResolvedValue([
    {id:'yt:1',artist:'Uploader',title:'Lida, tenderlybae - Грустный реп (speed up/nightcore)',duration:126},
    {id:'yt:2',artist:'ONDA ANDAR',title:'type london',duration:104},
    {id:'yt:3',artist:'HeavyM Software',title:'HeavyM mapping tutorial',duration:73},
    {id:'yt:4',artist:'PureSnow',title:'I WANNA BE HONEST - PureSnow (Official Video)',duration:142},
    {id:'yt:5',artist:'LONOWN',title:'addiction',duration:209},
    {id:'yt:6',artist:'lex amarni',title:'the kill 2',duration:122},
    {id:'yt:7',artist:'akkiemi',title:'truth yandere^^ (speed Up)',duration:89},
  ])
  const picks=await matchRows(rows,new AbortController().signal,undefined,856)
  expect(picks.map(p=>p.track?.id)).toEqual(['cat:yt:1','cat:yt:2',undefined,'cat:yt:4','cat:yt:5','cat:yt:6','cat:yt:7'])
  expect(picks[2].issue).toContain('обрезано')
  expect(picks.some(p=>p.selected)).toBe(false)
})
it('suggests a timed video with extra artist credit without guessing the artist',async()=>{
  vi.mocked(api.hubSearch).mockResolvedValue([])
  vi.mocked(api.hubSearchYT).mockResolvedValue([{id:'yt:test',artist:'Uploader',title:'ЕЁ ПАРЕНЬ (SLOWED) - SHLUZOV',duration:83}])
  const [pick]=await matchRows([{index:0,label:'Её парень (Slowed)',seconds:0}],new AbortController().signal,undefined,83)
  expect(pick.track?.id).toBe('cat:yt:test')
  expect(pick.selected).toBe(false)
})
it('ranks chapter versions separately and never auto-selects one-word guesses',async()=>{
  vi.mocked(api.hubSearch).mockImplementation(async q=>q==='kertazgem'?[{id:'3',artist:'X',title:'Kertazgem',duration:89}]:[])
  vi.mocked(api.hubSearchYT).mockImplementation(async q=>q==='тело'?
    [{id:'1',artist:'A',title:'Тело',duration:220},{id:'2',artist:'B',title:'Тело',duration:106}]:
    [{id:'4',artist:'Uploader',title:'Paradisio - Bailando (Sped Up + Nightcore)',duration:212}])
  const labels=['тело','KERTAZGEM(Bass boosted) [by taryu and arssy] (Slowed + Intro only)','bailando - paradisio (nightcoresped up)']
  const rows=labels.map((label,index)=>({index,label,seconds:[0,106,195][index]}))
  const picks=await matchRows(rows,new AbortController().signal,undefined,407)
  expect(picks.map(p=>p.choices?.[0]?.id)).toEqual(['cat:2','cat:3','cat:4'])
  expect(picks.map(p=>p.selected)).toEqual([false,false,true])
})

it('searches SoundCloud independently for SC only and tolerates a timeout',async()=>{
  const rows=[{index:0,label:'готичный ребенок - ничего не понимаю (sc only)',seconds:0}]
  vi.mocked(api.hubSearch).mockResolvedValue([])
  vi.mocked(api.hubSearchYT).mockResolvedValue(Array(8).fill({id:'yt:1',artist:'Other',title:'Other'}))
  vi.mocked(api.hubSearchSC).mockResolvedValueOnce([{id:'sc:123',artist:'Готичный ребёнок',title:'Ничего не понимаю',duration:79}]).mockRejectedValueOnce(new Error('timeout'))
  const find=()=>matchRows(rows,new AbortController().signal,undefined,79)
  expect((await find())[0].track?.id).toBe('cat:sc:123')
  expect(api.hubSearchSC).toHaveBeenCalledWith('готичный ребенок ничего не понимаю')
  expect((await find())[0].selected).toBe(false)
  vi.mocked(api.hubSearchSC).mockRejectedValueOnce(new Error('timeout'))
  vi.mocked(api.hubSearchYT).mockResolvedValueOnce([{id:'yt:abcdefghijk',artist:'Channel',title:'Готичный ребёнок — ничего не понимаю',duration:79}])
  const [fallback]=await find()
  expect(fallback.track?.id).toBe('cat:yt:abcdefghijk')
  expect(fallback.issue).toBeUndefined()
  expect(api.hubSearchYT).toHaveBeenCalledWith('готичный ребенок ничего не понимаю',true)
})

it('prefers a unique timed instrumental with producer credits over a short exact title',async()=>{
  const row={index:0,label:'xxxtentacion - teeth (instrumental)',seconds:0}
  const short={id:'sc:1',artist:'XXXTentacion',title:'Teeth (Instrumental)',duration:139}
  const full={...short,id:'sc:2',title:'Teeth [Instrumental] Prod. Willie G',duration:219}
  vi.mocked(api.hubSearch).mockResolvedValue([])
  const pick=async(tracks:typeof short[])=>{
    vi.mocked(api.hubSearchSC).mockResolvedValueOnce(tracks)
    return (await matchRows([row],new AbortController().signal,undefined,218))[0]
  }
  expect((await pick([short,full])).track?.id).toBe('cat:sc:2')
  for(const other of [{...full,artist:'Other'},{...full,duration:225},{...full,title:full.title+' Slowed'},{...full,title:'Teeth Prod. Willie G'}])
    expect((await pick([short,other])).selected).toBe(false)
  expect((await pick([short,full,{...full,id:'sc:3'}])).selected).toBe(false)
})

it('uses chapter lengths, deep hits and reversed video credits without substituting other versions',async()=>{
  const rows=['type london','A - B (sc only)','X - Teeth (instrumental)','11Eight - Фруктовый 1.0'].map((label,index)=>({label,index,seconds:[0,104,183,401][index]}))
  const tracks=[{id:'1',artist:'aery',title:'type london',duration:152},{id:'2',artist:'onda andar',title:'type london',duration:104},
    {id:'3',artist:'X',title:'Teeth',duration:218},{id:'4',artist:'11Eight',title:'Фруктовый 3.0 (Remix)',duration:88}]
  vi.mocked(api.hubSearch).mockResolvedValue([...tracks,...Array(8).fill(tracks[0]),{id:'5',artist:'A',title:'B',duration:79}])
  vi.mocked(api.hubSearchYT).mockResolvedValue([{id:'yt:abcdef12345',artist:'Uploader',title:'ФРУКТОВЫЙ 1.0 - 11EIGHT (FRUIT 1.0)',duration:88}])
  const picks=await matchRows(rows,new AbortController().signal,undefined,489)
  expect(picks.map(p=>p.track?.id)).toEqual(['cat:2','cat:5',undefined,'cat:yt:abcdef12345'])
})

it('does not guess the artist for ambiguous or untimed titles',async()=>{
  vi.mocked(api.hubSearch).mockResolvedValue(['A','B'].map(id=>({id,artist:id,title:'type london',duration:104})))
  const rows=[{index:0,label:'type london',seconds:0},{index:1,label:'type london',seconds:104}]
  expect((await matchRows(rows,new AbortController().signal)).some(r=>r.selected)).toBe(false)
})
it('flags a conflicting duration without silently choosing the slowed edition',async()=>{
  vi.mocked(api.hubSearch).mockResolvedValue([{id:'a',artist:'Luci4',title:'Bodypartz',duration:79},{id:'b',artist:'Luci4',title:'Bodypartz (Slowed)',duration:99}])
  const [pick]=await matchRows([{index:0,label:'Luci4 - Bodypartz',seconds:0}],new AbortController().signal,undefined,99)
  expect(pick.track?.id).toBe('cat:a')
  expect(pick.selected).toBe(false)
})
it('selects exact matches once and requires review for long videos',async()=>{
  vi.mocked(api.hubSearch).mockResolvedValue([{id:'cat:1',artist:'A',title:'B'}])
  const picks=await matchRows([0,1,2].map(index=>({index,label:'A — B',manual:index===0})),new AbortController().signal)
  expect(picks.map(r=>r.selected)).toEqual([false,true,false])
})
it('never creates an empty playlist and skips existing ids',async()=>{
  const signal=new AbortController().signal
  await commitRows([],{name:'New'},signal)
  expect(api.createPlaylist).not.toHaveBeenCalled()
  vi.mocked(api.playlistSongs).mockResolvedValue([{id:'cat:1'} as api.Song])
  const result=await commitRows([1,2].map(index=>({index,label:'song',selected:true,track:{id:'cat:'+index,title:'Song',artist:'Artist'}})),{id:'p',name:'P'},signal)
  expect(result.added).toBe(1); expect(result.skipped).toBe(1)
  expect(api.hubCall).toHaveBeenCalledWith('/catalog-playlists/p/tracks',expect.stringContaining('"id":"2"'))
})
it('counts a Hub error as failed and retries only that row',async()=>{
  vi.mocked(api.playlistSongs).mockResolvedValue([])
  vi.mocked(api.hubCall).mockResolvedValueOnce('{"error":"write failed"}')
  const rows=[1,2].map(index=>({index,label:'song',selected:true,track:{id:'cat:'+index,title:'Song',artist:'Artist'}}))
  const signal=new AbortController().signal
  const first=await commitRows(rows,{id:'p',name:'P'},signal)
  expect(first.failed).toEqual([1]); expect(first.added).toBe(1)
  vi.mocked(api.playlistSongs).mockResolvedValue([{id:'cat:2'},{id:'cat:1'}] as api.Song[])
  const retry=await commitRows(rows.slice(0,1),{id:'p',name:'P',previous:first.previous,order:first.order},signal)
  expect(retry.added).toBe(1)
  expect(api.hubCall).toHaveBeenLastCalledWith('/catalog-playlists/order',expect.stringContaining('["cat:1","cat:2"]'))
})
