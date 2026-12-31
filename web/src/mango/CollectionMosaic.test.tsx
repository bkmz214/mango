import { fireEvent, render } from '@testing-library/react'
import { expect, it } from 'vitest'
import { SearchLists } from './SearchLists'
import seeds from './playlistSeeds.json'

it('Hardstyle: заменяет битую обложку в карточке и заголовке, но не у самой песни', () => {
  const {container,getByText}=render(<SearchLists query="Hardstyle" catalog={async()=>({data:[]})} art={s=>s||''}
    personal={[]} visible={()=>true} play={()=>{}} saved={[]} refresh={async()=>{}} reset={()=>{}} pinned={[]} togglePin={()=>{}} requested="" />)
  const urls=()=>Array.from(container.querySelectorAll<HTMLImageElement>('.collection-art img'),img=>img.src)
  for(const view of ['card','head']) {
    if(view==='head') fireEvent.click(getByText('Hardstyle'))
    fireEvent.error(container.querySelector('.collection-art img')!)
    expect(new Set(urls()).size).toBe(4)
    expect(urls()).toEqual([3,4,7,8].map(i=>seeds[4][i].cover))
  }
  expect(container.querySelector<HTMLImageElement>('.track img')?.src).toBe(seeds[4][0].cover)
  for(let i=0;i<40 && container.querySelector('.collection-art img');i++) fireEvent.error(container.querySelector('.collection-art img')!)
  expect(container.querySelector('.collection-art.grid4')).toBeNull()
  expect(container.querySelector('.collection-art')?.textContent).toBe('♫')
})
