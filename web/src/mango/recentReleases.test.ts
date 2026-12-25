// @vitest-environment jsdom
import { expect, test } from 'vitest'
import { recentReleases } from './SearchLists'

test('Новинки: только последние 30 дней, без будущих дат, однофамильцев и повторов', async () => {
  const fetched:number[]=[]
  const catalog=async (args:object)=>{
    const {name,artist,section}=args as {name:string;artist:number;section?:string}
    if(!section)return {data:name==='dup'?[{name,id:2},{name,id:3}]:[{name,id:1}]}
    if(section==='albums')return {data:['2026-11-22','2026-11-23','2026-12-22','2026-12-23','2026-11-31'].map((release_date,i)=>({release_date,id:i+10}))}
    fetched.push(artist)
    return {data:[{id:artist,title:'Song',artist:{name}},{id:52,title:'Wrong',artist:{name:'other'}}]}
  }
  const rows=await recentReleases(['test','dup'],catalog,Date.parse('2026-12-22'))
  expect(fetched).toEqual([12,11])
  expect(rows.map(t=>t.id)).toEqual(['dz:12'])
})
