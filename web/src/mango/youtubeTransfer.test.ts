import {beforeEach,it,expect,vi} from 'vitest'
import {cleanLabel,candidates,matchRows,rankChoices} from './youtubeTransfer'
import {hubSearch} from '../api'

vi.mock('../api',()=>({
  hubCall:vi.fn(),createPlaylist:vi.fn(),playlistSongs:vi.fn(),searchSongs:vi.fn(async()=>[]),
  hubSearch:vi.fn(async()=>[]),hubSearchSC:vi.fn(async()=>[]),hubSearchYT:vi.fn(async()=>[]),
}))

const RAW_LABEL='ural mountains x она говорит отстань (TikTok Version + Full Remake) • [ 𝑴𝒊𝒐 Akiyama Edit ] •'
const HITS=[
  {id:'wrong-larp',artist:'DJ Portu',title:'Ural Mountains (Larp Version)',duration:79},
  {id:'wrong-other',artist:'DJ LINUSIK',title:'она говорит отстань / сучка сосет достала',duration:128},
  {id:'right-slow',artist:'RevengeREMIX',title:'Ural Mountains x она говорит отстань (Slowed + Bass Boosted)',duration:122},
  {id:'right-clean',artist:'ural mountains',title:'Она говорит отстань',duration:120},
]

beforeEach(()=>{vi.mocked(hubSearch).mockReset().mockResolvedValue([])})

it('cleanLabel убирает подпись эдитора, пакетный хвост TikTok и нормализует юникод',()=>{
  expect(cleanLabel(RAW_LABEL)).toBe('ural mountains x она говорит отстань')
  expect(cleanLabel('Nashi — NUMA (Official Video)')).toBe('Nashi — NUMA')
  expect(cleanLabel('Nashi — NUMA (Slowed + Reverb)')).toBe('Nashi — NUMA (Slowed + Reverb)')
})

it('candidates ищет в каталоге очищенный запрос, а не весь мусорный хвост',async()=>{
  vi.mocked(hubSearch).mockResolvedValueOnce(HITS)
  await candidates(RAW_LABEL,80)
  expect(hubSearch).toHaveBeenCalledWith('ural mountains x она говорит отстань')
})

it('rankChoices и matchRows ставят нужную песню выше нерелевантных Larp Version',async()=>{
  vi.mocked(hubSearch).mockResolvedValue(HITS)
  const ranked=rankChoices(HITS,RAW_LABEL,131)
  expect(ranked[0].id).toBe('right-slow')

  const rows=await matchRows([{index:0,label:RAW_LABEL,duration:131,seconds:0}],new AbortController().signal)
  expect(rows[0].track?.id).toBe('cat:right-slow')
  expect(rows[0].manual).toBe(true)
  expect(rows[0].choices?.[0]?.id).toBe('cat:right-slow')
})
