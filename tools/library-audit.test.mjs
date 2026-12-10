// Аудит библиотеки: пороги и загрузка модуля.
//
// Само сравнение звука требует venv с librosa и двух файлов на диске, поэтому
// здесь проверяются только пороги и то, что модуль импортируется. Живая
// проверка сравнения (2026-12-10): эталонный файл дал 0.967, чужой — 0.060,
// то есть порог 0.70 стоит между ними с большим запасом.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DUR_SUSPECT_SEC, AUDIO_MATCH_MIN, audioSimilarity, audit, ymFileUrl } from './library-audit.mjs'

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
