import {test,expect} from 'vitest'
import {renderToStaticMarkup} from 'react-dom/server'
import {TasteSummary} from './TasteSummary'
const base = {plays:3, artists:[{name:'Example',count:2}],tracks:[]}
test('old Hub and missing counters do not imply zero acceptance',()=>{
  expect(renderToStaticMarkup(<TasteSummary taste={base}/>)).toContain('Example')
  expect(renderToStaticMarkup(<TasteSummary taste={null}/>)).not.toContain('0%')
  expect(renderToStaticMarkup(<TasteSummary taste={{...base,wave:{starts:0,finishes:0,skips:0,saves:0}}}/>)).toContain('Пока нет')
})
test('separate wave outcomes from playlist coverage',()=>{
  const html = renderToStaticMarkup(<TasteSummary taste={{...base,playlist:{lists:2,total:100,matched:30,artists:55},wave:{starts:10,finishes:6,skips:2,saves:1}}}/>)
  expect(html).toContain('30 из 100')
  expect(html).toContain('Дослушивания')
  expect(html).toContain('Пропуски')
})
