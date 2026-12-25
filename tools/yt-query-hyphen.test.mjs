import test from 'node:test'
import assert from 'node:assert/strict'
import { searchCliVariants, ytQueryVariants } from './yt-query.mjs'

test('название с -Us находится по полному запросу без операторов исключения', async () => {
  const row = { id: 'abcdefghijk', title: 'Drill - R -Us', channel: 'SoeKidd - Topic', duration: 149 }
  const queries = []
  const hit = await searchCliVariants('SOEKidd', row.title, async query => {
    queries.push(query)
    return query === 'SOEKidd Drill R Us' ? [row] : []
  })
  assert.equal(hit?.id, row.id)
  assert.equal(queries.length, 1)
  assert.equal(ytQueryVariants('SOEKidd', row.title)[1], 'SOEKidd Drill - R -Us')
  assert.equal(ytQueryVariants('A', 'Lo-Fi - Live')[0], 'A Lo-Fi - Live')
})

test('упрощённый запрос сохраняет версию и не подменяет артиста', async () => {
  const title = 'Speakerbox (feat. Ohana Bam & Lafa Taylor) [F8 Remix]'
  assert.equal(ytQueryVariants('Bassnectar', title)[1], 'Bassnectar Speakerbox [F8 Remix]')
  assert.equal(ytQueryVariants('Test', 'Don’t Stop [Explicit]')[1], "Test Don't Stop")
  const search = channel => searchCliVariants('Test', 'Skyline (Official Audio)', async query =>
    query === 'Test Skyline' ? [{ id: 'abcdefghijk', title: 'Skyline (Official Audio)', channel, duration: 180 }] : [])
  assert.equal((await search('Test - Topic'))?.id, 'abcdefghijk')
  assert.equal(await search('Other - Topic'), null)
})

test('поиск по одному названию не выдаёт чужую запись даже как запасную', async () => {
  for (const [artist, title, channel, wrong] of [
    ['YungMeechy', 'Массовки', 'Vova Lert', 'Запись массовки'],
    ['Gritos', 'Trust Me', 'Pandora', 'Pandora - Trust Me (HQ)'],
    ['SHIZODANCE & DXNOHU', 'NESS', 'HEY-U Mediagroup', 'NESS - Granite Walls [Live Donauinselfest 2026]'],
  ]) {
    const rows = [{ id: 'abcdefghijk', title: wrong, channel, duration: 180 }]
    const resolve = () => searchCliVariants(artist, title, async q => q === title ? rows : [])
    assert.equal(await resolve(), null)
    rows.push({ id: 'lmnopqrstuv', title, channel: artist + ' - Topic', duration: 180 })
    const hit = await resolve()
    assert.equal(hit?.id, 'lmnopqrstuv')
    assert.deepEqual(hit.alt, [])
  }
})

test('служебные подписи необязательны, а версия обязательна даже на канале артиста', async () => {
  const find = (title, result) => searchCliVariants('Test', title, async () =>
    [{id: 'abcdefghijk', title: result, channel: 'Test - Topic', duration: 180}])
  for (const label of ['(feat. Guest)', '(Official Audio)', '[Explicit]']) {
    assert.ok(await find('Skyline ' + label, 'Skyline'))
  }
  for (const label of ['(Cover)', '(Remix)']) {
    assert.equal(await find('Skyline', 'Skyline ' + label), null)
    assert.equal(await find('Skyline ' + label, 'Skyline'), null)
  }
})
