import {cleanup,fireEvent,render,screen} from '@testing-library/react'
import {afterEach,expect,it,vi} from 'vitest'
import {artistNames,Discography} from './App2'

afterEach(()=>{cleanup();vi.unstubAllGlobals()})
it('оставляет каждого участника совместного трека доступным',()=>{
  expect(artistNames('Scythermane, Lili Xiong, DJ KVNXD, DJ DYLANFK')).toHaveLength(4)
  expect(artistNames('Human Resource 404')).toEqual(['Human Resource 404'])
})
it('загружает альбом за пределами топа и сохраняет разные версии',async()=>{
  const invoke=vi.fn().mockResolvedValueOnce(JSON.stringify({data:[{id:42,title:'Релиз'}]}))
    .mockResolvedValueOnce(JSON.stringify({data:[{id:1,title:'Песня',artist:{name:'Автор'}}],next:'more'}))
    .mockResolvedValueOnce(JSON.stringify({data:[{id:1,title:'Песня',artist:{name:'Автор'}},{id:2,title:'Песня (Live)',artist:{name:'Автор'}}]}))
  vi.stubGlobal('__TAURI_INTERNALS__',{invoke:(cmd:string,args:{section:string;artist:number})=>args.section==='credits'
    ? Promise.resolve(JSON.stringify({id:args.artist,artist:{name:'Автор'},contributors:[{name:'Автор',role:'Main'},{name:'Гость',role:'Main'},{name:'автор',role:'Main'}]}))
    : invoke(cmd,args)})
  const play=vi.fn()
  render(<Discography id={7} name="Автор" play={play}/>)
  fireEvent.click(await screen.findByText('Релиз'))
  fireEvent.click(await screen.findByText('Гость'))
  expect(play).not.toHaveBeenCalled()
  fireEvent.click(await screen.findByText('Ещё треки'))
  fireEvent.click(await screen.findByText('Песня (Live)'))
  expect(play.mock.calls[0][0].map((x:{id:string})=>x.id)).toEqual(['dz:1','dz:2'])
  expect(play.mock.calls[0][0][0].artist).toBe('Автор, Гость')
  expect(invoke.mock.calls[2][1]).toMatchObject({artist:42,offset:50,section:'tracks'})
})
