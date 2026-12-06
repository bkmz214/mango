// Тест-страж: ничего, что вызывается из таймеров/модуля, не должно лежать
// внутри handle().
//
// Почему он нужен. В hub-server.mjs тело handle() написано БЕЗ отступа, поэтому
// «функция на нулевом отступе» ничего не доказывает. В чате №26 я объявил
// evictYtCache внутри handle, а pruneAudioCache (уровень модуля) её вызывал —
// хаб падал через 5 секунд после старта с ReferenceError. Тесты этого не
// видели, потому что hub-server.mjs не импортируется: он сервер.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

const SRC = fs.readFileSync(new URL('./hub-server.mjs', import.meta.url), 'utf8').replace(/\r/g, '')

/** Границы функции по балансу скобок: { start, end } в номерах строк (1-based). */
function functionRange(src, signatureRe) {
  const lines = src.split('\n')
  const start = lines.findIndex((l) => signatureRe.test(l))
  if (start < 0) return null
  let depth = 0
  let opened = false
  for (let i = start; i < lines.length; i += 1) {
    for (const ch of lines[i]) {
      if (ch === '{') { depth += 1; opened = true } else if (ch === '}') depth -= 1
    }
    if (opened && depth === 0) return { start: start + 1, end: i + 1 }
  }
  return null
}

const handle = functionRange(SRC, /^async function handle\s*\(/)
const lines = SRC.split('\n')

/** Строка объявления функции верхнего уровня (не внутри handle). */
function declLine(name) {
  const re = new RegExp(`^(?:async\\s+)?function ${name}\\s*\\(`)
  const idx = lines.findIndex((l) => re.test(l))
  return idx < 0 ? -1 : idx + 1
}

test('handle() найден, границы определены', () => {
  assert.ok(handle, 'async function handle(req, res) не найдена')
  // Файл большой: если границы съехали, все проверки ниже станут бессмысленными.
  assert.ok(handle.end - handle.start > 3000, `handle подозрительно короткий: ${handle.start}..${handle.end}`)
})

test('evictYtCache объявлен ДО handle, а не внутри него', () => {
  const line = declLine('evictYtCache')
  assert.ok(line > 0, 'evictYtCache не найдена')
  assert.ok(line < handle.start, `evictYtCache на строке ${line}, а handle начинается с ${handle.start} — внутри handle её не видит pruneAudioCache`)
})

test('otherCacheBytes объявлен ДО handle', () => {
  const line = declLine('otherCacheBytes')
  assert.ok(line > 0, 'otherCacheBytes не найдена')
  assert.ok(line < handle.start, `otherCacheBytes на строке ${line} — внутри handle`)
})

test('pruneAudioCache объявлен ДО handle и вызывает evictYtCache', () => {
  const line = declLine('pruneAudioCache')
  assert.ok(line > 0, 'pruneAudioCache не найдена')
  assert.ok(line < handle.start, `pruneAudioCache на строке ${line} — внутри handle, а его зовёт таймер`)
  const body = lines.slice(line - 1, line + 4).join('\n')
  assert.match(body, /evictYtCache\(/, 'pruneAudioCache должен звать evictYtCache, иначе потолок общий не работает')
})

test('MIN_CACHE_FLOOR объявлен ДО handle', () => {
  const line = lines.findIndex((l) => /^const MIN_CACHE_FLOOR\s*=/.test(l)) + 1
  assert.ok(line > 0, 'MIN_CACHE_FLOOR не найден')
  assert.ok(line < handle.start, `MIN_CACHE_FLOOR на строке ${line} — внутри handle`)
})

test('cacheFileOk и dropBadCacheFile приходят из cache-lru, а не объявлены тут', () => {
  // Обе нужны и в /yt-warm, и в /yt-audio, и в фоновом замере — дублировать
  // их внутри handle значило бы завести вторую копию правил.
  assert.match(SRC, /import \{[^}]*cacheFileOk[^}]*\} from '\.\/cache-lru\.mjs'/)
  assert.match(SRC, /import \{[^}]*dropBadCacheFile[^}]*\} from '\.\/cache-lru\.mjs'/)
  assert.doesNotMatch(SRC, /^function cacheFileOk\s*\(/m)
  assert.doesNotMatch(SRC, /^function dropBadCacheFile\s*\(/m)
})
