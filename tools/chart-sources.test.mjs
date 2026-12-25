import test from 'node:test'
import assert from 'node:assert/strict'
import { countrySources, combineCharts, loadChart, parseShazam, parseYandex } from './chart-sources.mjs'

const track = (artist,title) => ({artist,title})
test('repeat appearances count once per service, versions and artists stay separate',()=>{
  const a=track('A & B','Зима')
  const rows=combineCharts([[track('C','Зима'),a,track('C','Зима')],[track('A, B','Зима (Remix)'),track('A, B','зима')]],50)
  assert.deepEqual(rows.map(x=>[x.artist,x.title,x.rank]),[['A & B','Зима',1],['C','Зима',2],['A, B','Зима (Remix)',3]])
})
test('Yandex uses all credits and preserves version',()=>{
  const t={id:37,title:'Зима',version:'Slowed',artists:[{name:'A'},{name:'B'}]}
  const [row]=parseYandex({result:{chart:{tracks:[{track:t}]}}})
  assert.equal(row.title,'Зима (Slowed)');assert.equal(row.artist,'A, B')
})
test('Shazam reads the chart, not other song links',()=>{
  const [row]=parseShazam('<div data-test-id="songItem"><span>1</span><a data-test-id="charts_userevent_list_songTitle" aria-label="Зима" href="/song/22/winter">Зима</a><a data-test-id="charts_userevent_list_artistName" aria-label="A &amp; B">A &amp; B</a></div></li><a href="/song/23/other">')
  assert.equal(row.artist,'A & B');assert.equal(row.title,'Зима');assert.equal(row.rank,1)
})
test('country restrictions, partial failure and no silent substitution',async()=>{
  assert.deepEqual(countrySources('us'),['apple','shazam'])
  const read=async s=>{if(s!=='yandex')throw Error('offline');return {items:[track('A','Song')]}}
  assert.deepEqual((await loadChart('ru','all',50,read)).sources,['yandex'])
  assert.equal((await loadChart('ru','shazam',50,read)).items.length,0)
  assert.equal((await loadChart('us','yandex',50,read)).items.length,0)
})
