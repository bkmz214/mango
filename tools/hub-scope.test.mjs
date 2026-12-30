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
import { resolveSongIds, trackKey } from './rank.mjs'

const SRC = fs.readFileSync(new URL('./hub-server.mjs', import.meta.url), 'utf8').replace(/\r/g, '')

test('разрешение локального файла не подменяет точный ID и обложку одноимённой версии', () => {
  const meta = { artist: 'Fixture', title: 'Same title' }
  const exact = { ...meta, songId: 'B'.repeat(22), cover: 'cover-b' }
  const hit = { songId: 'A'.repeat(22), cover: 'cover-a' }
  const map = new Map([[trackKey(meta.artist, meta.title), hit]])
  assert.deepEqual(resolveSongIds([exact, meta, { ...meta, songId: hit.songId }], map), [exact, { ...meta, ...hit }, { ...meta, ...hit }])
})

test('локальная волна сохраняет точный songId одноимённой записи', () => {
  const begin = SRC.indexOf('function localItem(')
  const end = SRC.indexOf('\n}\n', begin) + 2
  assert.ok(begin >= 0 && end > begin)
  const run = new Function('ndTitle', `
    const trackKey = (artist, title) => artist + '|' + title;
    const normStr = value => value.toLowerCase();
    const normalizeSongId = value => value || '';
    const ndCoverUrl = () => '';
    const findByKey = () => null;
    const getCatalog = () => [];
    ${SRC.slice(begin, end)}
    return localItem;
  `)(new Map())
  const row = { artist: 'Fixture', title: 'Same title', songId: 'second-file' }
  const map = new Map([['Fixture|Same title', { songId: 'first-file' }]])
  const selected = run(row, map)
  assert.equal(selected.id, 'second-file')
  assert.equal(selected.songId, 'second-file')
  assert.equal(run({ ...row, songId: undefined }, map).songId, 'first-file')
})

test('персональная волна подмешивает библиотеку только в общем режиме', async () => {
  const begin = SRC.indexOf('    let localAdded = 0\n', SRC.indexOf('    const ladder = await buildWaveLadder('))
  const end = SRC.lastIndexOf('\n', SRC.indexOf('waveList = blendNewReleases(', begin)) + 1
  assert.ok(begin > 0 && end > begin)
  const run = Object.getPrototypeOf(async function () {}).constructor(
    'scope', 'waveList', 'mergeLocalIntoWave',
    `const limit = 24, events = [], navMap = null, excluded = null, url = null;
     const waveLocalShare = () => 0.25, onboarding = false, openingSize = () => 1, ladder = { meta: {} };
     ${SRC.slice(begin, end)}
     return waveList;`,
  )
  const merge = async (head) => ({ results: [...head, 'library'], added: 1 })
  assert.deepEqual(await run('all', ['catalog'], merge), ['catalog', 'library'])
  assert.deepEqual(await run('new', [], merge), [])
  assert.deepEqual(await run('own', ['own'], merge), ['own'])
})

test('нулевая новизна сохраняет очередь и резерв без подмешивания', () => {
  const call = SRC.indexOf('waveList = blendNewReleases(')
  const begin = SRC.lastIndexOf('\n', call) + 1
  const end = SRC.indexOf('\n', call)
  assert.ok(call > 0 && end > begin)
  const run = new Function('novelty', 'waveList', 'blendNewReleases', `
    const personal = true, onboarding = false, ladder = { degraded: false, meta: {} }, events = [], limit = 1, cleanWave = x => x;
    ${SRC.slice(begin, end)}
    return waveList;
  `)
  const queue = ['ranked', 'reserve']
  const blend = () => ['fresh']
  assert.strictEqual(run(0, queue, blend), queue)
  assert.deepEqual(run(0.5, queue, blend), ['fresh'])
})

test('волна, микс, недельный микс и станции используют общую шкалу старой истории', () => {
  for (const route of ['/wave', '/mix', '/weekly', '/station']) {
    const marker = `url.pathname === '${route}'`
    const start = SRC.indexOf(marker)
    assert.ok(start >= 0, `не найден маршрут ${route}`)
    const next = SRC.indexOf("url.pathname === '", start + marker.length)
    const block = SRC.slice(start, next > 0 ? next : SRC.length)
    assert.match(block, /rankingEventsFor\(/, `${route} не применяет вес старой истории после онбординга`)
  }
})

test('догрузка волны соблюдает режим «Только новое»', () => {
  const start = SRC.indexOf('// Добор после всех фильтров:')
  const end = SRC.indexOf('// Разрядка первичного артиста', start)
  assert.ok(start > 0 && end > start)
  const block = SRC.slice(start, end)
  assert.match(block, /const onlyNew = scope === 'new'/)
  assert.match(block, /onlyNew,\s*\n/)
  assert.match(block, /heardDays: onlyNew \? null : 14/)
})

/**
 * Границы функции по балансу скобок: { start, end } в номерах строк (1-based).
 * Скобки внутри строк ('{'), шаблонных литералов и комментариев не считаем:
 * раньше startsWith('{') сдвигала баланс на +1 и handle() «не закрывался».
 */
function codeBracesOnly(line, st) {
  let out = ''
  if (!('last' in st)) { st.last = ''; st.word = '' }
  function setNormal(ch) {
    if (!ch) return
    if (/\s/.test(ch)) { st.word = ''; return }
    if (/[A-Za-z0-9_$]/.test(ch)) { st.word += ch; st.last = st.word; return }
    st.word = ''
    st.last = ch
  }
  function regexAllowed() {
    const last = st.last || ''
    if (!last || last === 'regex' || last === 'value') return !last
    if (/^[A-Za-z0-9_$]+$/.test(last)) {
      return ['return', 'case', 'throw', 'typeof', 'void', 'delete', 'in', 'of', 'instanceof', 'new', 'else', 'do', 'yield', 'await'].includes(last)
    }
    return /^[({[=,:;!&|?+\-*%^~<>]$/.test(last)
  }
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i]
    const next = line[i + 1]
    const top = st[st.length - 1]
    if (!top || top.t === 'expr') {
      if (ch === '/' && next === '/') break
      if (ch === '/' && next === '*') { st.push({ t: 'bc' }); i += 1; continue }
      if (ch === "'") { st.push({ t: 'sq' }); st.last = 'value'; st.word = ''; continue }
      if (ch === '"') { st.push({ t: 'dq' }); st.last = 'value'; st.word = ''; continue }
      if (ch === '`') { st.push({ t: 'tpl' }); st.last = 'value'; st.word = ''; continue }
      if (ch === '/' && regexAllowed()) {
        i += 1
        let inClass = false
        for (; i < line.length; i += 1) {
          const c = line[i]
          if (c === '\\') { i += 1; continue }
          if (c === '[') inClass = true
          else if (c === ']') inClass = false
          else if (c === '/' && !inClass) break
        }
        while (i + 1 < line.length && /[a-z]/i.test(line[i + 1])) i += 1
        st.last = 'regex'
        st.word = ''
        out += ' '
        continue
      }
      if (top && top.t === 'expr') {
        if (ch === '{') top.d += 1
        else if (ch === '}') {
          top.d -= 1
          if (top.d === 0) { st.pop(); st.last = 'value'; st.word = ''; continue }
        }
        setNormal(ch)
        out += ch
        continue
      }
      setNormal(ch)
      out += ch
      continue
    }
    if (top.t === 'bc') {
      if (ch === '*' && next === '/') { st.pop(); i += 1 }
      continue
    }
    if (top.t === 'sq' || top.t === 'dq') {
      if (ch === '\\') { i += 1; continue }
      if ((top.t === 'sq' && ch === "'") || (top.t === 'dq' && ch === '"')) st.pop()
      continue
    }
    if (top.t === 'tpl') {
      if (ch === '\\') { i += 1; continue }
      if (ch === '`') { st.pop(); continue }
      if (ch === '$' && next === '{') { st.push({ t: 'expr', d: 1 }); st.last = '{'; st.word = ''; i += 1 }
    }
  }
  return out
}

function functionRange(src, signatureRe) {
  const lines = src.split('\n')
  const start = lines.findIndex((l) => signatureRe.test(l))
  if (start < 0) return null
  let depth = 0
  let opened = false
  const st = []
  for (let i = start; i < lines.length; i += 1) {
    const clean = codeBracesOnly(lines[i], st)
    for (const ch of clean) {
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
  assert.ok(handle.end - handle.start > 7000, `handle обрезан на regex-литерале: ${handle.start}..${handle.end}`)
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

// --- Состояние, которое обязано жить дольше одного запроса ---
//
// Это тот же класс бага, что evictYtCache, только тише: локальная переменная не
// падает, а просто не работает. Кнопка «Стоп» ставила флаг в области своего
// запроса, а цикл импорта читал флаг в области другого — остановить импорт было
// нельзя. Кэш Navidrome с TTL 10 минут начинал каждый запрос с пустого и заново
// обходил весь Navidrome. Проверяем именно отсутствие локальных объявлений.
const MUST_BE_GLOBAL = [
  { name: 'ndCache', re: /^const ndCache = \(globalThis\.__ndCache \|\|= /m },
  { name: 'ndTitle', re: /^const ndTitle = \(globalThis\.__ndTitle \|\|= /m },
  { name: 'синглтон входа Яндекса (ymDevice)', re: /^const ymDevice = deviceLogin\(ymLoginStart, ymLoginPoll\)$/m },
  { name: 'libWarming', re: /const libWarming = \(globalThis\.__libWarming \|\|= / },
  { name: 'trackWarming', re: /const trackWarming = \(globalThis\.__trackWarming \|\|= / },
  { name: 'sourceProbe', re: /^const sourceProbe = \(globalThis\.__sourceProbe \|\|= /m },
  { name: 'TEMPO_BOX', re: /^const TEMPO_BOX = \(globalThis\.__tempoBox \|\|= /m },
  { name: 'libVectorsSave', re: /const libVectorsSave = \(globalThis\.__libVectorsSave \|\|= / },
  { name: 'интервал паузы эмбеддера', re: /globalThis\.__embedderPauseTimer = setInterval/ },
  // Флаг паузы эмбеддера жил локально в handle(): таймер держал паузу в своей
  // копии, а /perf читал свою — всегда false. Диагностика врала ровно тогда,
  // когда её спрашивают: «эмбеддер работает», пока он на паузе (2026-12-12).
  { name: 'флаг паузы эмбеддера', re: /globalThis\.__embedderPaused = shouldPause/ },
  { name: 'очередь управления эмбеддером', re: /globalThis\.__embedderLock = / },
  { name: 'счётчик эмбедда в полёте', re: /globalThis\.__embedInFlight = / },
  { name: 'путь к certifi', re: /globalThis\.__sslCertFile = found/ },
  { name: 'кэш результата certifi', re: /^const sslCert = \(globalThis\.__sslCert \|\|= /m },
  { name: 'дедупликация раннего поиска', re: /^const earlySearchBusy = \(globalThis\.__earlySearchBusy \|\|= /m },
  { name: 'память пула Яндекса', re: /^const ymPoolMemory = \(globalThis\.__ymPoolMemory \|\|= /m },
  { name: 'in-flight запрос пула Яндекса', re: /^const ymPoolFlight = \(globalThis\.__ymPoolFlight \|\|= /m },
  { name: 'таймер прогрева пула Яндекса', re: /^const ymPoolWarm = \(globalThis\.__ymPoolWarm \|\|= /m },
  { name: 'подтверждённый возрастной отказ', re: /^const ageRejectedPlayback = \(globalThis\.__ageRejectedPlayback \|\|= new Map\(\)\)/m },
  { name: 'кэш лирики audset', re: /^const audsetLyricsCache = \(globalThis\.__audsetLyricsCache \|\|= new Map\(\)\)/m },
  { name: 'таймер seed-векторов', re: /globalThis\.__seedFlush = setTimeout/ },
  { name: 'таймер кэша резолва', re: /globalThis\.__resolveFlush = setTimeout/ },
]

for (const { name, re } of MUST_BE_GLOBAL) {
  test(`состояние «${name}» живёт на globalThis, а не в одном запросе`, () => {
    assert.match(SRC, re, `${name} больше не на globalThis — вернулся баг «состояние умирает с запросом»`)
  })
}

test('код входа Яндекса живёт в замыкании синглтона ymDevice и общий для /ym-login и /ym-status', () => {
  // После перевода /ym-login на ym-device.mjs код и опрос живут в замыкании deviceLogin,
  // созданном один раз на верхнем уровне модуля, а не на globalThis. Проверяем тот же
  // инвариант: переменные не объявляются заново внутри create()/запроса.
  const ymDeviceSrc = fs.readFileSync(new URL('./ym-device.mjs', import.meta.url), 'utf8')
  const letPos = ymDeviceSrc.indexOf('let pending, current')
  const createPos = ymDeviceSrc.indexOf('async function create()')
  assert.ok(letPos > 0 && createPos > letPos, 'pending/current должны жить в замыкании deviceLogin выше create()')
  assert.match(SRC, /return json\(res, 200, await ymDevice\.start\(\)\)/)
  assert.match(SRC, /\.\.\.ymDevice\.status\(\)/)
})

test('волна по треку не молчит и не подменяется личным профилем при сбое seed-вектора', () => {
  assert.match(SRC, /withEmbedderLock\(async \(\) => \{\s*globalThis\.__embedInFlight =/)
  assert.match(SRC, /if \(!seedVec\) return json\(res, 200, \{ results: \[\], error: 'не удалось определить вектор трека', degraded: 'seed' \}\)/)
})

test('локальных объявлений этого состояния не осталось', () => {
  // `let` внутри handle — ровно та форма, из которой выросли три бага.
  for (const decl of [
    /^\s*let ymCancel =/m,
    /^\s*let ymCode =/m,
    /^\s*let ymUrl =/m,
    /^\s*let ymPolling =/m,
    /^\s*let seedFlush =/m,
    /^\s*let resolveFlush =/m,
    /^\s*const ndCache = \{/m,
    /^\s*const ndTitle = new Map\(\)/m,
    /^\s*const sourceProbe = createProbeCache\(\)/m,
    /^\s*const TEMPO_BOX = \{/m,
    /^\s*const libWarming = new Set\(\)/m,
    /^\s*const trackWarming = new Set\(\)/m,
    /^\s*let sslCertFile = /m,
    /^\s*let earlySearchBusy = /m,
    /^\s*let ymPoolMemory = /m,
    /^\s*let ymPoolFlight = /m,
    /^\s*const ymPoolWarmTimer = setTimeout/m,
    /^\s*const ageRejectedPlayback = new Map\(\)/m,
    /^\s*const audsetLyricsCache = new Map\(\)/m,
  ]) {
    assert.doesNotMatch(SRC, decl, 'вернулось локальное объявление: ' + decl)
  }
})

test('readJsonBody не оставляет промис висеть при обрыве клиента', () => {
  // Без 'aborted'/'error' промис не резолвился и не реджектился: замыкание
  // запроса не освобождалось, таймаута на ожидание не было.
  const i = SRC.indexOf('function readJsonBody')
  assert.ok(i > 0, 'readJsonBody не найдена')
  const body = SRC.slice(i, i + 1200)
  assert.match(body, /req\.on\('aborted'/, 'нет обработчика обрыва клиента')
  assert.match(body, /req\.on\('error'/, 'нет обработчика ошибки запроса')
})

test('JSON-файлы пишутся атомарно, а не поверх', () => {
  // writeFileSync поверх файла при обрыве оставлял обрезанный JSON, а чтение
  // молча возвращало [] — история и дизлайки стирались без следа.
  assert.match(SRC, /function writeJsonAtomic\(/, 'нет атомарной записи')
  assert.match(SRC, /renameSync\(tmp, file\)/, 'атомарная запись должна идти через rename')
  for (const fn of ['writeDislikes', 'writeSearches', 'writeHistory']) {
    const i = SRC.indexOf('function ' + fn + '(')
    assert.ok(i > 0, fn + ' не найдена')
    const body = SRC.slice(i, SRC.indexOf('\n', i))
    assert.match(body, /writeJsonAtomic\(/, fn + ' пишет не атомарно')
  }
})

test('GET /config не отдаёт пароль чужому Origin', () => {
  // Ответ уходит с Access-Control-Allow-Origin: *, поэтому без проверки пароль
  // Navidrome читала любая открытая страница, дёрнув 127.0.0.1:4540/config.
  // При этом сам роут НЕ блокируем: иначе мастер первого запуска зависел бы от
  // того, какой Origin пришлёт webview.
  assert.doesNotMatch(
    SRC,
    /MUTATING_GET = new Set\(\[[^\]]*'\/config'/,
    '/config нельзя целиком блокировать по Origin — сломается мастер первого запуска'
  )
  const i = SRC.indexOf("if (url.pathname === '/config') {")
  assert.ok(i > 0, 'GET /config не найден')
  const body = SRC.slice(i, i + 900)
  assert.match(body, /originAllowed\(req, url\)/, 'GET /config не проверяет Origin')
  assert.match(body, /password: ownOrigin \? C\.navidrome\.password : ''/, 'пароль отдаётся без проверки Origin')
})
