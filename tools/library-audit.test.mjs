// Аудит библиотеки: пороги и загрузка модуля.
//
// Само сравнение звука требует venv с librosa и двух файлов на диске, поэтому
// здесь проверяются только пороги и то, что модуль импортируется. Живая
// проверка сравнения (2026-12-10): эталонный файл дал 0.967, чужой — 0.060,
// то есть порог 0.70 стоит между ними с большим запасом.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DUR_SUSPECT_SEC, AUDIO_MATCH_MIN, audioSimilarity, audit, ymFileUrl, versionKind, searchVariants } from './library-audit.mjs'
import { titleOverlap, TITLE_MATCH_MIN } from './track-verify.mjs'

test('порог расхождения длительности — секунды, а не доли', () => {
  assert.ok(DUR_SUSPECT_SEC >= 1, 'слишком строго: slowed-версии дадут ложные подозрения')
  assert.ok(DUR_SUSPECT_SEC <= 10, 'слишком мягко: подмена в 20 секунд пройдёт')
})

test('порог совпадения звука отделяет эталон от чужого', () => {
  // Замер: тот же трек 0.90-0.98, другая запись 0.03-0.09.
  assert.ok(AUDIO_MATCH_MIN > 0.3, 'ниже 0.3 совпадёт что угодно')
  assert.ok(AUDIO_MATCH_MIN < 0.9, 'выше 0.9 slowed-версия не пройдёт')
})

test('функции экспортированы и вызываемы', () => {
  assert.equal(typeof audioSimilarity, 'function')
  assert.equal(typeof audit, 'function')
})

// --- сборка ссылки на файл из download-info ---
// Баг 2026-12-10: здесь читался тег <p>, которого в XML нет. Подставлялось
// "undefined", nginx отвечал 410, и это списали на троттлинг Яндекса. Инструмент
// полдня не мог скачать ни один эталон, а выглядело как блокировка.

test('ymFileUrl: собирает host/get-mp3/s/ts+path', () => {
  const url = ymFileUrl({ host: 'mds.storage.yandex.net', s: 'abc', ts: '123', path: '/rmusic/X' })
  assert.equal(url, 'https://mds.storage.yandex.net/get-mp3/abc/123/rmusic/X')
});

test('ymFileUrl: aac даёт get-aac', () => {
  const url = ymFileUrl({ host: 'h', s: 's', ts: 't', path: '/p' }, 'aac')
  assert.ok(url.includes('/get-aac/'), url)
});

test('ymFileUrl: нет path — пустая строка, а не "undefined" в URL', () => {
  // Ровно этот случай и давал 410: тег <p> отсутствует, get('p') → undefined.
  assert.equal(ymFileUrl({ host: 'h', s: 's', ts: 't' }), '')
  assert.equal(ymFileUrl({ host: 'h', s: 's', ts: 't', path: '' }), '')
});

test('ymFileUrl: пустые части — отказ, а не битая ссылка', () => {
  assert.equal(ymFileUrl({}), '')
  assert.equal(ymFileUrl(null), '')
  assert.equal(ymFileUrl({ host: 'h', s: '', ts: 't', path: '/p' }), '')
});

// --- классификация версии трека ---
// Баг 2026-12-10: инструмент сравнивал только звук, поэтому «назван slowed,
// внутри оригинал» проходил как «ок» — звук-то тот же трек.

test('versionKind: super slowed не путается с slowed', () => {
  // «super slowed» содержит «slowed»: порядок проверок важен.
  assert.equal(versionKind('destiny (Super Slowed)'), 'super-slowed')
  assert.equal(versionKind('destiny (Slowed)'), 'slowed')
  assert.equal(versionKind('TRACK - ULTRA SLOWED'), 'super-slowed')
});

test('versionKind: sped up, nightcore, bass boost', () => {
  assert.equal(versionKind('X-COOL! (Sped Up)'), 'sped')
  assert.equal(versionKind('Track (Speed Up)'), 'sped')
  assert.equal(versionKind('Track nightcore'), 'sped')
  assert.equal(versionKind('Tous les mêmes - Slowed + Bass Boost'), 'slowed')
});

test('versionKind: без маркера — оригинал', () => {
  assert.equal(versionKind('nashi - ENIGMA'), 'original')
  assert.equal(versionKind('WECK DIE NACHBARN AUF'), 'original')
  assert.equal(versionKind(''), 'original')
});

// --- варианты поискового запроса ---
// Полное имя файла сужает выдачу до одного результата: на «DXNOHU - destiny
// (Super Slowed)» Яндекс отдаёт 1 кандидата, на «DXNOHU destiny» — четыре.

test('searchVariants: полное имя, без скобок, без дефисов', () => {
  const v = searchVariants('DXNOHU - destiny (Super Slowed)')
  assert.ok(v.includes('DXNOHU - destiny (Super Slowed)'), 'нет исходного варианта: ' + JSON.stringify(v))
  assert.ok(v.includes('DXNOHU - destiny'), 'нет варианта без скобок: ' + JSON.stringify(v))
  assert.ok(v.includes('DXNOHU destiny (Super Slowed)'), 'нет варианта без дефиса: ' + JSON.stringify(v))
});

test('searchVariants: короткий запрос не размножается', () => {
  const v = searchVariants('ENIGMA')
  assert.deepEqual(v, ['ENIGMA'])
});

test('searchVariants: длинный хвост обрезается до трёх слов', () => {
  const v = searchVariants('Virtuals - Monster - Hardtekk Extra Long Tail')
  assert.ok(v.some((x) => x.split(' ').length === 3), 'нет трёхсловного варианта: ' + JSON.stringify(v))
});

test('searchVariants: пустое и мусорное не даёт вариантов', () => {
  assert.deepEqual(searchVariants(''), [])
  assert.deepEqual(searchVariants('   '), [])
});

// --- «не совпало» и «нечем проверить» — разные вещи ---
// Баг 2026-12-11: когда в Яндексе нет нужного трека, поиск отдаёт чужие
// («slxughter fatalism» -> «Molested Slaughter»), звук не совпадает, и верная
// загрузка выбрасывалась как подмена. Теперь такая проверка — unchecked.

test('titleOverlap: чужие названия не совпадают', () => {
  assert.ok(titleOverlap('fatalism', 'Molested Slaughter') < TITLE_MATCH_MIN)
});

test('titleOverlap: то же название — полное совпадение', () => {
  assert.equal(titleOverlap('BLOW HARDSTYLE', 'BLOW HARDSTYLE'), 1)
});

test('titleOverlap: версия в скобках не мешает', () => {
  // «destiny (Super Slowed)» против «destiny (Slowed)» — тот же трек.
  assert.ok(titleOverlap('destiny (Super Slowed)', 'destiny (Slowed)') >= TITLE_MATCH_MIN)
});

test('TITLE_MATCH_MIN отделяет «наш трек» от «чужого»', () => {
  assert.ok(TITLE_MATCH_MIN > 0.2, 'слишком мягко: чужой трек пройдёт как наш')
  assert.ok(TITLE_MATCH_MIN < 0.9, 'слишком строго: переставленные слова не пройдут')
});
