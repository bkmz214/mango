// Аудит библиотеки: пороги и загрузка модуля.
//
// Само сравнение звука требует venv с librosa и двух файлов на диске, поэтому
// здесь проверяются только пороги и то, что модуль импортируется. Живая
// проверка сравнения (2026-12-10): эталонный файл дал 0.967, чужой — 0.060,
// то есть порог 0.70 стоит между ними с большим запасом.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DUR_SUSPECT_SEC, AUDIO_MATCH_MIN, audioSimilarity, audit } from './library-audit.mjs'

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
