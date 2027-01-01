#!/usr/bin/env node
import './gpu-cleanup-cli.mjs'
import './uninstall-cleanup-cli.mjs'
import { gpuCleanup, checkCuda } from './gpu-cleanup.mjs'
import { updateDiscord } from './discord-presence.mjs'
import { jobs as youtubeJobs, preview as previewYoutube } from './yt-preview.mjs'
import { catalogOrBackup, exactRelease, firstArtist, verifiedReserve, searchOnce, reserveHealth, unavailableTracks, searchScImport } from './yt-query.mjs'
import { localReserve } from './local-reserve.mjs'
// HTTP-обёртка над Hub для приложения. Порт 4540.
import { spawn } from 'node:child_process'
import http from 'node:http'
import { execFile, execFileSync } from 'node:child_process'
import path from 'node:path'
import fs from 'node:fs'
import crypto from 'node:crypto'
import { deezerSearch, deezerTrack, downloadTrack, itunesArtistSearch, itunesSearch, killCurrentChild, hasYmRecording, scanLibrary, scSearch, ytSearch, ymAuthCheck, ymAuthState, ymDownload, ymLoginPoll, ymLoginStart, ymPlaylistTracks, ymSearch, ymStreamUrl, ymToken } from './hub.mjs'
import { buildYandexTasteEvents, emptyYandexTaste, fetchYandexTaste, readYandexTaste, writeYandexTaste, yandexTasteStats } from './yandex-taste.mjs'
import { nodeJsRuntimeArgs } from './node-runtime.mjs'
import { getScClientId, scYtDlpArgs, scMatchTrack, scMatchSeed, resetScClientCache, scSearchDirect } from './sc-direct.mjs'
import { createTransfer, selectTracks } from './ym-transfer.mjs'
import { fetchAudsetLyrics } from './audset-lyrics.mjs'
import { resolveDownloadRequest, downloadYmWithFallback } from './download-request.mjs'
import { ytChainBudget, ytDirectBudget, ytExtractDeadline } from './yt-budget.mjs'
import { AsyncLocalStorage } from 'node:async_hooks'
import { alternateIds, artistCandidates, ytQueryVariants, searchCliVariants } from './yt-query.mjs'
import { RESOLVE_VERSION, isMusicCategory, loadResolveCache, parseCandidates, pickBest, saveResolveCache, tokens } from './yt-resolve.mjs'
import { parallelFetch } from './yt-fetch.mjs'
import { WarmBackoff } from './yt-warm-backoff.mjs'
import { CLIENT_GONE, waitForDelivery } from './delivery-wait.mjs'
import { createLimiter } from './yt-limiter.mjs'
import { createExtractor } from './yt-daemon.mjs'
import { embedderShouldPause } from './playback-pause.mjs'
import { raceCold, streamToResponse } from './yt-stream.mjs'
import { indexAll } from './embed.mjs'
import { LISTEN_TYPES, WEIGHTS, eventWeight, feedbackEvents, skipPenalties, artistFatigue, playedRatio, rankMix, tasteProfile, trackKey, normStr, normalizeSongId, normalizeYmId, buildSongIdMap, resolveSongIds, SONG_ID_RE, localDateKey, withManualDislikes, listenedRecently, dislikedTracks, buildWhy, RECENT_DAYS, MAX_PER_ARTIST } from './rank.mjs'
import { openCatalog, countTracks, countWithVectors, findByKey, findByDeezerId, getVector, normalizeKey, listWithVectors, upsertTrack, setVector, setTrend, liveTrends } from './catalog.mjs'
import { makeTimings, matrixBytes, humanBytes } from './perf.mjs'
import { evictLru, cacheStats as dirCacheStats, capMbFromEnv, cacheFileOk, dropBadCacheFile, sharedCapBytes, ytCacheKey } from './cache-lru.mjs'
import { measureLoudness, gainDbFor, gainFactorFor } from './loudness.mjs'
import { addAiMark, removeAiMark, aiKeySet, aiKey, aiBaseKeyFromKey } from './ai-marks.mjs'
import { ymPoolTrackFromRaw } from './ym-pool.mjs'
import { SOURCES, autoSources, createProbeCache, sampleSpeed, SLOW_KBPS } from './sources.mjs'
// Вкус станции по жанрам. Вынесен из этого файла ради теста: функция уже один
// раз была молча сломана (SELECT без genre), и заметить это было нечем.
import { eventsForGenres, catalogGenrePool } from './station-taste.mjs'
// Ось «спокойное ↔ энергичное» из эмбеддингов: станции занятий отбирают по
// звуку, а не по названию жанра — жанры в каталоге отражают источник, не звук.
import { calmAxis, heavyAxis, negateAxis, orthogonalAxis, rankedByAxis, rankedByEnergy, blendAxis } from './energy-axis.mjs'
import { ACTIVITIES, tempoBand } from './stations-spec.mjs'
import { sleepSearch } from './sleep-search.mjs'
const searchSleep = sleepSearch(itunesSearch)
import { deviceLogin } from './ym-device.mjs'
const ymDevice = deviceLogin(ymLoginStart, ymLoginPoll)
import { activityPool, sleepPool, stationFill, stationHistory, stationOrder, pickOwnTracks, blendStationTracks, isMixOrOutlier, slowedTitle, spreadStationArtists } from './station-selection.mjs'
import { ymAudioMatch, stripEditionSuffix } from './yt-query.mjs'
import { isAiTagged } from '../web/src/ai-tags.ts'
const fillStation = stationFill(itunesSearch)
import { freshWave } from './wave-fresh.mjs'
const blendNewReleases = freshWave(itunesSearch)
import { buildProfile, buildProfiles, playlistDirections, rankCatalog, profileFromSeed, blendProfiles, cosine, READY_EVIDENCE, sessionRows, policySessionRows, TEMPO_FILTER_BPM } from './wave-catalog.mjs'
import { sessionEvents, sessionState, blendSession } from './session-context.mjs'
import { createListenStore, buildListenEvent } from './listen-store.mjs'
import { policySession, rankPolicyWave, POLICY_VERSION } from './wave-policy.mjs'
import { createWaveStore } from './wave-impressions.mjs'
import { onboardingWeightedEvents } from './onboarding-weight.mjs'
import { createDebouncedSave } from './debounced-save.mjs'
import { readTempoCache } from './tempo-scan.mjs'
import { dropExcluded, excludeSetOfParams, waveWant, waveKeyOf, heardIdsFromEvents, recentlySkippedKeys } from './wave-exclude.mjs'
import { createUnplayableStore } from './unplayable-wave.mjs'
import { filterByDislikes, artistDislikeSet, langDislikeSet, dislikeKeyOf } from './dislike-levels.mjs'
import { parseLocalShare, pickLocalCandidates, mergeLocalInto, deferSkipped } from './wave-local.mjs'
import { pickPersonalTracks, mergePersonalIntoWave, orderPersonal, PERSONAL_SHARE } from './wave-personal.mjs'
import { backfillGenreTags, styleAnchors, styleTagForGenre } from './genre-styles.mjs'
import { buildTasteSeeds, canonicalArtist, splitArtistName, fetchArtistRadio, scoreOnlineTrack, onlineWaveItem, yandexOnlineWaveItem, selectOnline, blendOnlineIntoWave, onlineShare, isHolidayTitle, yandexArtistMatches, orderCatalogByReadiness, spreadCatalogInWave, relaxCooledOnline, scArtistMatches, soundcloudOnlineWaveItem, interleaveOnlineSources, mergeDiscoveryIntoOnline } from './wave-online.mjs'
import { itunesTracksFor, normArtist } from './grow-sources.mjs'
import { seedsFromSearches, seedsFromPlaylists, seedsFromLikes, seedsFromHistory, mergeTasteSeeds } from './taste-seeds.mjs'
import { buildWaveLadder } from './wave-ladder.mjs'
import { savedArtwork } from './import-art.mjs'
import { rankWaveAsync } from './wave-rank-client.mjs'
import { ymTasteLists } from './hub.mjs'
import { ensureNavidromeLibrary } from './navidrome-library.mjs'
import { matchTasteTracks } from './onboarding.mjs'
import { matrixFor, centerVector, profileCosine, cosinePair, forgetMatrix } from './vector-cache.mjs'
import { buildVersionTaste, addSpeedHints, arrangeVersions, capSpeedVersions } from './version-taste.mjs'
import { spaceArtists, capArtists } from './artist-spacing.mjs'
import { withFallbackTimestamps } from './dislikes-time.mjs'
import { pickMatchingPreview } from './preview-match.mjs'
import { enrichGraphFromListenBrainz, loadJsonCache } from './listenbrainz.mjs'
import { saveGraph } from './catalog-graph.mjs'
import { growthBatch, growthTarget } from './wave-growth.mjs'
import { artistNameParts, buildClusters, buildStyleTiles, buildOnboardingProfile, resolveChoiceTags, styleProfile, saveChoice, readChoice, saveProfile, readProfile, tagLabel, playlistTasteProfile } from './onboarding.mjs'
import { coldStartPrior, libraryProfile } from './library-seed.mjs'
import { matchLibraryFiles } from './library-seed.mjs'
import { cfg, ensureConfigFile, applyConfigPatch, DATA_DIR, ROOT, migrateLegacyDataDir, ensureSeedFile, insideLibrary } from './config.mjs'
import { hardwareReport, optionsFor, detectHardware, gpuDir, OPTIONS } from './hardware.mjs'
import { pipHost, ensurePip, ensureWeights, hasWeights } from './py-bootstrap.mjs'
import { migrate, readSchemaVersion, SchemaTooNewError, SCHEMA_VERSION } from './schema.mjs'
import { runtimeStatus, downloadPlan, ensureRuntime } from './fetch-runtime.mjs'
import { needsSeed, readSeedQueries, readSeedSections, runFirstRunSeed, publicSeed, SEED_FIRST, SEED_USABLE } from './first-run-seed.mjs'
import { searchSeeds } from './catalog-seed.mjs'
import { alchemyVector, pathWaypoints } from './wave-lab.mjs'
import { activeSnoozes, addSnooze, removeSnooze, filterSnoozed, skipReport, setArtistTuning, artistTuningMap } from './feedback-rules.mjs'
import { forgottenFromEvents, releaseRadarFilter, verifiedReleaseRadar, RELEASE_MIN_ARTIST_WEIGHT, RELEASE_MIN_SIMILARITY } from './shelves.mjs'
import { fetchListenBrainzCf, fetchLastFmSimilar, submitListenBrainzListen } from './external-recs.mjs'
import { embedMissing } from './catalog-embed.mjs'
import { COUNTRIES, normalizeCountry, countryName, fetchChart } from './charts.mjs'
import { countrySources, loadChart } from './chart-sources.mjs'
import { mergeTrends, regionsLabel, DEFAULT_REGIONS, trendTitleOk } from './trending.mjs'
import { langProfile, langMultipliers, catalogLangShares, topLangs, trackLang, dominantLang } from './lang.mjs'
import { eraStationList, ERA_STATION_MIN } from './release-year.mjs'
import { yearProfile, yearMultipliers, catalogYearShares } from './year-signal.mjs'
import { affinityMap, affinitySeeds, graphReserve, artistGroupKey } from './artist-affinity.mjs'
import { buildTasteFilter, artistCooldownPenalties, tasteFilterBlocks, skippedArtistCooldowns, ARTIST_COOLDOWN_PENALTY, positiveOtherTaste, isCooledArtistName } from './taste-guards.mjs'
import { artistMatches } from './grow-sources.mjs'
import { mergeYandex, syncYandexPlaylists, storePath as playlistStorePath } from './catalog-playlists.mjs'
import { cachedPlaylistTaste, discoveryBonus, playlistTrackKey } from './playlist-taste.mjs'
import { matchWaveRecording, waveRecordingKey } from './wave-recording-identity.mjs'
import { backgroundLibrary } from './library-background.mjs'
const analyzeLocal = backgroundLibrary()
const readPlaylistTaste = cachedPlaylistTaste()
import { snapshotHub, prepareHubRestore } from './profile-hub.mjs'
import { recoverHubRestore, hubRestoreDecision, beginHubRestore, finishHubRestore } from './profile-journal.mjs'
import { isDeepStrictEqual } from 'node:util'
import { listPlaylists as listCatalogPlaylists, getPlaylist as getCatalogPlaylist, registerPlaylist as registerCatalogPlaylist, deletePlaylist as deleteCatalogPlaylist, addTrack as addCatalogTrack, removeTrack as removeCatalogTrack, setOrder as setCatalogOrder, summary as catalogPlaylistSummary, renamePlaylist as renameCatalogPlaylist } from './catalog-playlists.mjs'

const testListen = globalThis.__mangoTestListen
let autoSeedPending = !testListen
if (process.argv.slice(2).includes('--test-mode') && !testListen) throw Error('Missing isolated startup')
const PORT = testListen ? 0 : Number(process.env.MANGO_HUB_PORT) || 4540

// Эмбеддер: один адрес на весь хаб. Без него засев останавливается на треках.
const EMBED_URL = process.env.EMBEDDER_URL || 'http://127.0.0.1:8090'
// Настройки: data/config.json, env или автопоиск. Файл создаётся при первом запуске,
// чтобы пользователю было что править.
ensureConfigFile()
const C = cfg()
// Пути читаем через функции, а не снимком: мастер первого запуска меняет их на ходу,
// и без перезапуска хаба новые ffmpeg/python/audioCache должны уже работать.
const audioCacheDir = () => C.paths.audioCache
const pyBin = () => C.paths.python || 'python'
const youtubeImport = youtubeJobs((source, signal) => previewYoutube(source, signal, pyBin()))
// Файлы фич — в DATA_DIR, а не в ROOT/data.
//
// Раньше здесь было path.join(C.root, 'data', ...), и в собранном exe C.root —
// это папка установки: seaRoot() не находит рядом data и отдаёт cwd. Отсюда
// история, дизлайки и события прослушивания писались в <установка>/data:
// обновление (оно заменяет папку установки) их стирало, а удаление оставляло
// мусором. В дереве разработчика баг не виден, потому что там ROOT/data и
// DATA_DIR — одна и та же папка.
const FEATURES = path.join(DATA_DIR, 'features.json')
/** features.json парсится только при изменении файла: это 28-мерные векторы
 *  на весь каталог, и раньше он читался синхронно на каждый /weekly, /features,
 *  /local/similar и т.п. */
function readFeatures() {
  let stamp = 'missing'
  try {
    const st = fs.statSync(FEATURES)
    stamp = `${st.mtimeMs}:${st.size}`
  } catch { return {} }
  const cache = (globalThis.__featuresRead ||= { stamp: '', value: null })
  if (cache.stamp === stamp && cache.value) return cache.value
  try {
    const value = JSON.parse(fs.readFileSync(FEATURES, 'utf8'))
    cache.stamp = stamp
    cache.value = value && typeof value === 'object' ? value : {}
  } catch {
    cache.stamp = stamp
    cache.value = {}
  }
  return cache.value
}

// Recover before migrations can repopulate missing files or clients can write.
// An unreadable journal must stop startup instead of serving a mixed profile.
recoverHubRestore(DATA_DIR)

// Перенос из <установка>/data: у тех, кто запускал сборку до этой правки,
// история и дизлайки лежат там. Копируем только отсутствующее; старые файлы
// оставляем на месте — удалять чужие данные молча нельзя.
const legacyMoved = !testListen && migrateLegacyDataDir(path.join(C.root, 'data'), DATA_DIR)
if (legacyMoved) console.log(`[data] перенёс ${legacyMoved} файл(ов) из ${path.join(C.root, 'data')} в профиль`)
// Кэш темпа вложен в установщик: без него станции с целью по темпу
// на чистой установке ведут себя как раньше (фича есть, эффекта нет).
if (!testListen && ensureSeedFile('tempo.json', 'tempo-seed.json')) console.log('[data] разложил вложенный кэш темпа')
// Пометки «сгенерировано ИИ» объявлены здесь, а не рядом с /dislikes: обработчики
// вида /search стоят в этом же теле выше по файлу, и объявленный ниже const был для
// них в TDZ — readAiMarks() молча возвращал пустой список, фильтр не работал.
// Ручные пометки «сгенерировано ИИ»: в файлах нет ни тегов, ни C2PA (всё
// перекодировано ffmpeg), поэтому признак ведёт пользователь. Логика и ключи —
// tools/ai-marks.mjs, покрыты tools/ai-marks.test.mjs.
const AI_MARKS_FILE = path.join(path.dirname(FEATURES), 'ai-marks.json')
function readAiMarks() { try { return JSON.parse(fs.readFileSync(AI_MARKS_FILE, 'utf8')) } catch { return [] } }
function writeAiMarks(list) { try { fs.writeFileSync(AI_MARKS_FILE, JSON.stringify(list)) } catch { /* ignore */ } }
const jobs = new Map()
let transfer
function getTransfer() {
  return transfer ||= createTransfer({ dir: DATA_DIR, jobs, exists: hasYmRecording, scan: scanLibrary, getCatalogPlaylist,
    download: (track, log, pct) => {
      const id = String(track?.id || '')
      const ymDigits = id.match(/^(?:ym:)(\d+)$/)?.[1] || (!track.fromCatalog ? id.match(/^(\d+)$/)?.[1] : undefined)
      if (ymDigits) {
        return downloadYmWithFallback({ ...track, id: 'ym:' + ymDigits, ymImportId: 'ym:' + ymDigits, fromCatalog: false },
          { ymDownload: (m, l, p) => ymDownload(m, l, p), ytDownload: (m, l, p) => downloadTrack(m, l, p), onLog: log }, pct)
      }
      return downloadTrack({ ...track, ymImportId: track.ymImportId || track.id }, log, pct)
    } })
}
const searchCache = new Map()
function cacheGet(k) {
  const v = searchCache.get(k)
  if (!v) return null
  if (Date.now() - v.t >= 600000) { searchCache.delete(k); return null }
  searchCache.delete(k)
  searchCache.set(k, v)
  return v.v
}
// LRU: карта не растёт бесконечно
function cacheSet(k, v) {
  if (searchCache.size >= 500) {
    const oldest = searchCache.keys().next().value
    if (oldest !== undefined) searchCache.delete(oldest)
  }
  searchCache.delete(k)
  searchCache.set(k, { t: Date.now(), v })
}
/**
 * Пока человек дописывает запрос, точного ключа ещё нет. Отдаём свежий
 * результат более короткого префикса (до 4 символов короче), чтобы выдача
 * не мигала пустотой на каждое нажатие. Только чтение: новый ключ не создаём.
 */
function cacheGetPrefix(kind, q, noAi) {
  const min = Math.max(2, q.length - 4)
  for (let n = q.length - 1; n >= min; n -= 1) {
    const key = kind + q.slice(0, n) + (noAi ? '|noai' : '')
    const v = searchCache.get(key)
    if (v && Date.now() - v.t < 30000) return v.v
  }
  return null
}
const imgCache = new Map()
const IMG_MAX = 2 * 1024 * 1024
function sniffImage(buf) {
  if (!buf || buf.length < 12) return ''
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg'
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png'
  if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46) return 'image/gif'
  if (buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP') return 'image/webp'
  if (buf.toString('latin1', 0, 2) === 'BM') return 'image/bmp'
  return ''
}
// состояние yt-кэша должно жить между запросами, а не создаваться на каждый
const ytWarming = new Map() // key -> promise: /yt-audio ждёт прогрев, а не отвечает 503
const ytDownloading = new Map()
const scDownloading = (globalThis.__scDownloading ||= new Map())
// Какие файлы кэша уже меряем на громкость: без этого каждый запрос /yt-gain
// запускал бы свой ffmpeg на тот же трек.
const ytGainMeasuring = new Map()
let seq = 0
let indexing = null

// Статус установки в том виде, в каком его видит фронт: без внутренних полей.
/** Сколько мегабайт уже лежит в папке установки: это и есть прогресс. */
function dirSizeMb(dir) {
  if (!dir) return 0
  let total = 0
  const walk = (p) => {
    let entries = []
    try { entries = fs.readdirSync(p, { withFileTypes: true }) } catch { return }
    for (const e of entries) {
      const full = path.join(p, e.name)
      if (e.isDirectory()) walk(full)
      else { try { total += fs.statSync(full).size } catch { /* файл исчез — не беда */ } }
    }
  }
  walk(dir)
  return Math.round(total / 1048576)
}

// Состояние докачки комплекта (ffmpeg/Python/yt-dlp). Одно на процесс: гонки
// двух одновременных загрузок в одну папку не нужны.
function runtimeState() {
  return (globalThis.__runtimeInstall ||= { running: false, log: [], done: false, error: '', startedAt: 0 })
}
function publicRuntime() {
  const s = runtimeState()
  const st = runtimeStatus()
  const plan = downloadPlan()
  return {
    // Что стоит и какой версии — по манифесту в папке.
    ffmpeg: st.ffmpeg,
    python: st.python,
    ytdlp: st.ytdlp,
    dir: st.dir,
    // Что имеет смысл докачать: пусто — человеку ничего делать не нужно.
    plan: plan.plan,
    running: Boolean(s.running),
    done: Boolean(s.done),
    error: s.error || '',
    startedAt: s.startedAt || 0,
    log: (s.log || []).slice(-5),
  }
}

/**
 * Скачать веса MuQ. Вынесено из обработчика установки: тот же путь нужен,
 * когда torch уже стоит, а весов нет — тогда pip заново не гоняем.
 */
function beginWeights(INST) {
  INST.phase = 'weights'
  ensureWeights({
    root: ROOT,
    log: (m) => {
      INST.lines.push(String(m).slice(0, 200))
      if (INST.lines.length > 40) INST.lines.shift()
    },
    onProgress: (name, got) => { INST.downloadedMb = Math.round(got / 1048576) },
  }).then(() => {
    INST.running = false
    INST.done = true
    INST.phase = ''
    INST.needsRestart = true
    globalThis.__hwCache = null
  }).catch((e) => {
    // torch оставляем: 2.7 ГБ уже на диске, сеть — не повод их сносить.
    INST.running = false
    INST.done = true
    INST.phase = ''
    INST.needsRestart = true
    INST.error = 'torch поставлен, но веса не скачались: ' + String((e && e.message) || e).slice(0, 160)
    globalThis.__hwCache = null
  })
}

function publicInstall() {
  const i = globalThis.__hwInstall || {}
  return {
    running: Boolean(i.running),
    backend: i.backend || "",
    startedAt: i.startedAt || 0,
    done: Boolean(i.done),
    error: i.error || "",
    needsRestart: Boolean(i.needsRestart),
    // Фаза: пусто, пока идёт pip, и 'weights' на скачивании весов MuQ.
    phase: i.phase || '',
    downloadedMb: i.downloadedMb || 0,
    verified: Boolean(i.verified),
    // Последние строки pip: по ним видно, что процесс жив, а не завис.
    tail: (i.lines || []).slice(-6),
    // Настоящий прогресс: pip не даёт процент, зато даёт байты на диске.
    sizeMb: dirSizeMb(i.dir || ""),
    expectedMb: i.expectedMb || 0,
  }
}
function readJsonBody(req, max = 32768) {
  return new Promise((resolve, reject) => {
    let raw = ''
    let done = false
    // Один исход на запрос: иначе обрыв клиента и последующий 'end' давали два
    // вызова, а 'aborted'/'error' не давали вовсе — промис висел вечно, и
    // замыкание запроса не освобождалось (таймаута у ожидания не было).
    const fail = (e) => { if (done) return; done = true; reject(e) }
    const ok = (v) => { if (done) return; done = true; resolve(v) }
    req.on('data', (c) => {
      if (done) return
      raw += c
      if (raw.length > max) { req.destroy(); fail(new Error('тело слишком большое')) }
    })
    req.on('end', () => { try { ok(JSON.parse(raw || '{}')) } catch (e) { fail(e) } })
    // Клиент ушёл посреди тела (закрыл вкладку, оборвалась сеть) — не ждём
    // конца, которого не будет.
    req.on('aborted', () => fail(new Error('клиент оборвал запрос')))
    req.on('error', (e) => fail(e))
  })
}

function json(res, code, obj) {
  const body = JSON.stringify(obj)
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' })
  res.end(body)
}

/**
 * Запись JSON через временный файл и rename.
 *
 * Почему не writeFileSync напрямую: обрыв питания или падение посреди записи
 * оставляли обрезанный JSON, а чтение при битом файле молча возвращает [] —
 * то есть история прослушиваний и дизлайки стирались без единой строки в логе.
 * rename в пределах одной папки атомарен, поэтому файл всегда либо старый, либо
 * новый, но не половинчатый.
 */
function writeJsonAtomic(file, value) {
  try {
    const tmp = file + '.tmp'
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(tmp, JSON.stringify(value))
    fs.renameSync(tmp, file)
    globalThis.__jsonListCache?.delete(file)
    return true
  } catch (e) {
    console.error('json save ' + path.basename(file) + ':', String((e && e.message) || e))
    return false
  }
}

// --- защита мутирующих эндпоинтов ---
// Без Origin (curl, Rust-команды Tauri, node) — пропускаем; с Origin — только свои:
// dev-сервер на loopback, webview Tauri, либо общий секрет HUB_TOKEN.
const HUB_TOKEN = String(process.env.HUB_TOKEN || '')
const TAURI_ORIGINS = new Set(['http://tauri.localhost', 'https://tauri.localhost', 'tauri://localhost'])
function originAllowed(req, url) {
  const origin = req.headers.origin
  if (!origin) return true
  if (/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(origin)) return true
  if (TAURI_ORIGINS.has(origin)) return true
  if (HUB_TOKEN && (req.headers['x-hub-token'] === HUB_TOKEN || url.searchParams.get('token') === HUB_TOKEN)) return true
  return false
}
// GET-роуты, которые обязаны проходить проверку Origin, хотя ничего не меняют.
//
// /config сюда НЕ входит намеренно: блокировать его целиком — значит рисковать
// мастером первого запуска, если Origin собранного webview окажется не тем,
// что в списке. Вместо этого /config не отдаёт пароль чужому Origin (см. ниже):
// утечка закрыта, а настройки читаются откуда угодно.
const MUTATING_GET = new Set(['/open', '/index', '/yt-warm'])

// --- TTL завершённых job: /jobs не должен расти бесконечно ---
const JOB_TTL = 10 * 60 * 1000
const jobDoneAt = new Map()
function pruneJobs() {
  const now = Date.now()
  for (const [id, j] of jobs) {
    const done = j.status === 'done' || j.status === 'error'
    if (!done) { jobDoneAt.delete(id); continue }
    const t = jobDoneAt.get(id)
    if (t == null) { jobDoneAt.set(id, now); continue }
    if (now - t > JOB_TTL) { jobs.delete(id); jobDoneAt.delete(id) }
  }
  if (jobs.size > 50) {
    const finished = [...jobs.entries()]
      .filter(([, j]) => j.status === 'done' || j.status === 'error')
      .sort((a, b) => (jobDoneAt.get(a[0]) || 0) - (jobDoneAt.get(b[0]) || 0))
    for (const [id] of finished.slice(0, Math.max(0, jobs.size - 50))) { jobs.delete(id); jobDoneAt.delete(id) }
  }
}

// --- Кэш yt-аудио: вытеснение по ОБЪЁМУ, а не по возрасту ---
// Правило площадок: сколько влезло — столько и живёт, вытесняется самый
// давний. Логика вынесена в tools/cache-lru.mjs, чтобы её можно было
// покрыть тестами (tools/cache-lru.test.mjs) и переиспользовать.
const YT_CACHE_CAP_MB = capMbFromEnv()
const YT_CACHE_CAP = YT_CACHE_CAP_MB * 1024 * 1024

function ytCacheDir() {
  return path.join(audioCacheDir(), 'yt')
}

/** Сколько занято во втором каталоге кэша: yt и sc делят один потолок. */
function otherCacheBytes(dir) {
  const root = path.resolve(audioCacheDir())
  const self = path.resolve(dir)
  const other = self === path.join(root, 'yt') ? path.join(root, 'sc') : path.join(root, 'yt')
  try { return dirCacheStats(other).bytes } catch { return 0 }
}

// Ниже этого не вытесняем, даже если второй каталог занял почти всё: кэш
// на 30 МБ бесполезен, а трек весит в среднем 3 МБ.
const MIN_CACHE_FLOOR = 64 * 1024 * 1024

/**
 * Вытеснение кэша yt-аудио с ОБЩИМ потолком на yt и sc.
 *
 * Объявлено на уровне модуля, а не внутри handle(): pruneAudioCache вызывается
 * из таймера вне handle, и версия внутри handle давала ReferenceError —
 * хаб падал через 5 секунд после старта.
 */
function evictYtCache(dir, force = false) {
  // Полный readdir/stat кэша после каждого скачанного трека — лишняя
  // синхронная работа в горячем /yt-audio. Раз в 30 секунд достаточно:
  // потолок 1.5 ГБ не успевает уехать заметно за это время.
  const now = Date.now()
  // Троттлинг отдельный для каждого каталога: yt и sc не должны глушить
  // вытеснение друг друга одним общим таймером.
  const state = (globalThis.__evictYtState ||= new Map())
  const at = state.get(dir) || 0
  if (!force && now - at < 30000) return
  state.set(dir, now)
  const t0 = Date.now()
  try {
    evictLru(dir, sharedCapBytes(YT_CACHE_CAP, otherCacheBytes(dir), MIN_CACHE_FLOOR))
  } finally {
    globalThis.__perf?.record('evictYtCache', Date.now() - t0)
  }
}

function pruneAudioCache() {
  return evictYtCache(ytCacheDir(), true)
}

/** Сколько сейчас занято и сколько разрешено — для /perf и настроек. */
function audioCacheStats() {
  // Кэшей два: yt (файлы после yt-dlp) и sc (SoundCloud через HLS).
  // Потолок общий — иначе они по отдельности не ограничивают диск.
  const yt = dirCacheStats(ytCacheDir())
  const sc = dirCacheStats(path.join(audioCacheDir(), 'sc'))
  return { files: yt.files + sc.files, bytes: yt.bytes + sc.bytes, capBytes: YT_CACHE_CAP, capMb: YT_CACHE_CAP_MB }
}

// --- каталог: много песен, похожих по названию ---
import { rankCatalog as rankSearchResults, normWords, diceSim } from './catalog-search.mjs'

// медленный источник не должен задерживать весь поиск
function within(promise, ms) {
  const safe = promise.catch(() => [])
  return Promise.race([safe, new Promise((res) => setTimeout(() => res([]), ms))])
}

async function catalogSearch(q, opts = {}) {
  const words = q.split(/\s+/).filter(Boolean)
  const variants = [q]
  if (words.length >= 2) {
    variants.push(words.slice(0, -1).join(' '))
    variants.push(words.slice(1).join(' '))
  }
  if (words.length >= 3) variants.push(words.slice(0, 2).join(' '))
  const uniq = [...new Set(variants)].slice(0, opts.variants || 4)
  const lim = opts.limits || { itunes: 50, deezer: 40, ym: 25 }
  const max = opts.max || 80

  const groups = await Promise.all(uniq.map((v) => Promise.all([
    within(itunesSearch(v, lim.itunes), 2500),
    within(deezerSearch(v, lim.deezer), 1800),
    within(ymSearch(v, lim.ym), 2000),
  ]).then((g) => g.flat())))

  return rankSearchResults(q, groups.flat(), max)
}

const CATALOG_FILE = path.join(DATA_DIR, 'catalog.db')
// Комплектный каталог первого запуска лежит рядом с exe. Нужен только новому
// профилю: без него мастер вкуса ждал бы холодный эмбеддинг несколько минут,
// а первая волна оставалась пустой. Чужую базу никогда не перезаписываем.
const BUNDLED_CATALOG = path.join(ROOT, 'catalog-seed.db')
if (!testListen && !fs.existsSync(CATALOG_FILE) && fs.existsSync(BUNDLED_CATALOG)) {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true })
    fs.copyFileSync(BUNDLED_CATALOG, CATALOG_FILE)
    console.log('[data] разложил комплектный каталог первого запуска')
  } catch (e) {
    console.error('[data] не удалось разложить комплектный каталог:', String((e && e.message) || e))
  }
}
// Профиль новее приложения: писать в него нельзя. Пустая строка — всё в порядке.
let schemaBlock = ''
let schemaVersionNow = 0
const CATALOG_MIN = Math.max(1, Number(process.env.WAVE_CATALOG_MIN || 100))
let catalogDb = null
let catalogChecked = 0

// Каталог открывается лениво: файла может не быть на первом запуске, а хаб
// обязан стартовать. Объявление — на верхнем уровне, потому что getCatalog
// нужен и фоновым таймерам (автозасев), а не только роутам внутри handle().

function getCatalog() {
  // Профиль новее приложения — не открываем вовсе: любая запись испортит
  // данные, которых эта сборка не понимает.
  if (schemaBlock) return null
  if (catalogDb) return catalogDb
  if (Date.now() - catalogChecked < 60000) return null
  catalogChecked = Date.now()
  try {
    catalogDb = openCatalog(CATALOG_FILE)
    // Разовый бэкфилл стилевых тегов по жанрам iTunes: без него поп, рок,
    // джаз, классика и остальные не попадали в плитки онбординга.
    try {
      const fixed = backfillGenreTags(catalogDb)
      if (fixed.updated) console.log('[catalog] стилевые теги по жанрам: +' + fixed.updated)
    } catch { /* старый каталог без genre — не критично */ }
    return catalogDb
  } catch {
    catalogDb = null
    return null
  }
}

// Предпочтения для ручного и фонового засева каталога.
function seedPreferredGenres() {
  try {
    const choice = readChoice(path.join(DATA_DIR, 'onboarding.json'))
    if (!choice) return []
    return [...resolveChoiceTags(getCatalog(), choice), ...(choice.artists || [])]
  } catch { return [] }
}

// Фоновые операции (прогрев, докачка) живут дольше своего запроса: если такая
// цепочка упадёт без обработчика, Node 15+ по умолчанию валит процесс целиком.
// Именно так хаб умирал на треке, для которого не нашлось ни одного ролика.
// Теперь это след в логе, а не тишина вместо музыки.
process.on('unhandledRejection', (e) => {
  console.error('hub unhandled:', String((e && e.stack) || e).slice(0, 400))
})

// Keep the advertised idle timeout short, but allow a queued request to reach
// the parser during a burst of catalog work. This does not extend request deadlines.
let restoring = null
let activeWrites = 0
const profileActions = new Set(['/profile/snapshot', '/profile/decision', '/profile/begin', '/profile/commit', '/profile/rollback'])
const server = http.createServer({ keepAliveTimeoutBuffer: 15000 }, (req, res) => {
  if (testListen) {
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Connection', 'close')
    const gain = req.url.startsWith('/yt-gain?') && /^[A-Za-z0-9_-]{11}$/.test(new URLSearchParams(req.url.slice(9)).get('ytId') || '')
    const profile = profileActions.has(req.url) && req.method === 'POST' && process.argv.includes('--test-profile')
    const wave = testListen.realWaveRoute && (req.url.startsWith('/wave?') || req.url.startsWith('/stream-url?exactRecording=1&'))
    const playlist = testListen.realPlaylistRoute && req.url.startsWith('/wave-playlist?')
    const stations = testListen.realStationsRoute && req.url === '/stations'
    const clip = testListen.realAudioRoute && req.url.startsWith('/sc-clip?')
    const labGet = testListen.realWaveRoute && req.method === 'GET' && ['/shelves', '/external-sources', '/snoozes', '/wave/tune', '/wave/skip-report', '/wave/alchemy', '/wave/path', '/wave/quality'].some((p) => req.url === p || req.url.startsWith(p + '?'))
    const labWrite = testListen.realWaveRoute && (req.method === 'POST' || req.method === 'DELETE') && ['/snoozes', '/wave/tune', '/external-sources', '/listen'].some((p) => req.url === p)
    const onboarding = testListen.realOnboardingRoute && ((req.method === 'POST' && ['/onboarding/choice', '/onboarding/collections'].includes(req.url)) ||
      (req.method === 'GET' && ['/onboarding/clusters', '/onboarding/progress', '/onboarding/status'].includes(req.url)))
    const yandexTaste = testListen.realYandexTasteRoute && req.url.startsWith('/yandex-taste')
    const tasteRecs = testListen.realTasteRecommendations && req.method === 'GET' && (req.url.startsWith('/weekly?') || req.url.startsWith('/mix?'))
    if (!profile && !onboarding && !labWrite && !yandexTaste && !tasteRecs && (req.method !== 'GET' || (req.url !== '/health' && !req.url.startsWith('/yt-audio?') && !gain && !wave && !playlist && !stations && !clip && !labGet))) return json(res, 404, {})
  }
  if (restoring && !['/profile/decision', '/profile/commit', '/profile/rollback', '/health'].includes(req.url)) {
    return json(res, 409, { error: 'Идёт восстановление профиля' })
  }
  if (req.method !== 'GET' && req.method !== 'HEAD' && !profileActions.has(req.url)) {
    activeWrites++
    res.once('close', () => { activeWrites-- })
  }
  // Обработчик async, и любая ошибка внутри убивала процесс целиком:
  // http.createServer не ловит reject промиса. Ловили это на /artists —
  // одна опечатка в коде гасила весь сервис вместе с музыкой.
  // Теперь: 500 клиенту, след в stderr, процесс живёт.
  handle(req, res).catch((e) => {
    console.error('hub handler:', String((e && e.stack) || e).slice(0, 2000))
    try {
      if (!res.headersSent) json(res, 500, { error: String((e && e.message) || e).slice(0, 200) })
      else res.end()
    } catch { /* соединение уже закрыто */ }
  })
})

function ytCachePath(dir, key, videoId, currentId) {
  const webm = path.join(dir, key + '.webm')
  if (cacheFileOk(webm)) {
    if (videoId) return webm
    try {
      const stamp = JSON.parse(fs.readFileSync(webm + '.json', 'utf8'))
      const resolvedId = currentId?.()
      if (stamp?.v === RESOLVE_VERSION && stamp.id && (!resolvedId || resolvedId === stamp.id)) return webm
    } catch { /* Каталожный WebM готов только после записи паспорта. */ }
  }
  return path.join(dir, key + '.m4a')
}

function ytFileKey(artist, title, quality, ytId) {
  // Windows не различает регистр имён файлов, а идентификаторы YouTube различают.
  if (ytId) return 'video.' + Buffer.from(ytId).toString('hex') + (quality === 'eco' ? '.eco' : '')
  return ytCacheKey(artist, title, quality)
}

function ytDirectKey(artist, title, ytId) {
  return ytId ? 'video:' + ytId : (artist + '|' + title).toLowerCase()
}

/**
 * Соседние rr-хосты для той же подписанной ссылки googlevideo: медленная или
 * молчащая нода не должна заставлять ждать полного переизвлечения. Формат
 * ссылки: https://rr3---sn-xxxx.googlevideo.com/videoplayback?...
 */
function ytMirrorUrls(base) {
  const m = /^(https?:\/\/)rr(\d+)(---[a-z0-9.-]+\.googlevideo\.com)(\/.*)$/i.exec(String(base || ''))
  if (!m) return []
  const list = []
  for (const n of [2, 6, 1, 3]) {
    if (n !== Number(m[2])) list.push(m[1] + 'rr' + n + m[3] + m[4])
  }
  return list
}

const playback = new AsyncLocalStorage()
const validTrace = id => typeof id === 'string' && /^[a-zA-Z0-9_-]{8,36}$/.test(id)
function deliveryEvent(stage, fields = {}, ctx = playback.getStore()) {
  if (ctx?.trace) console.log('[delivery]', JSON.stringify({ trace: ctx.trace, at: Date.now(), stage, ...fields }))
}

// Доступно и фоновому таймеру, который работает вне handle().
async function embedTrackUrl(srcUrl, background = false) {
  if (!background) try { await fetch(EMBED_URL + '/resume', { method: 'POST', signal: AbortSignal.timeout(3000) }) } catch { /* сервис недоступен */ }
  const r = await fetch(EMBED_URL + '/embed', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url: srcUrl }), signal: AbortSignal.timeout(60000),
  })
  if (!r.ok) throw new Error('embed ' + r.status)
  const j = await r.json()
  if (!Array.isArray(j?.vec) || !j.vec.length) throw new Error('embed: пустой вектор')
  return Float32Array.from(j.vec)
}

// Внутренний вызов планировщика: HTTP-запрос не может совпасть по ссылке.
const catalogTickRequest = Object.assign(new http.IncomingMessage(null), { method: 'GET', url: '/grow' })
// Состояние пула плейлистов Яндекса — на уровне модуля: handle() вызывается на
// каждый запрос и доходит до объявлений в теле функции только после ранних
// маршрутов. Раньше const'ы стояли внутри handle(), и /onboarding/collections
// ловил TDZ (Cannot access 'ymPoolFlight' before initialization).
const YM_POOL_FILE = path.join(DATA_DIR, 'ym-station-pool.json')
const YM_POOL_TTL = 30 * 60 * 1000
const YM_POOL_V = 2
const ymPoolMemory = (globalThis.__ymPoolMemory ||= { at: 0, tracks: null, diskTried: false })
const ymPoolFlight = (globalThis.__ymPoolFlight ||= { current: null })
const ymPoolWarm = (globalThis.__ymPoolWarm ||= { timer: null, at: 0 })
async function handle(req, res) {
  const url = new URL(req.url, 'http://127.0.0.1:' + PORT)
  const ytId = url.searchParams.get('ytId')
  if (req.method === 'GET' && url.pathname === '/yt-audio' && !url.searchParams.has('prepare') && !playback.getStore()) {
    const trace = url.searchParams.get('trace')
    const ctx = { trace: validTrace(trace) ? trace : null, retry: url.searchParams.get('retry') === '1' }
    if (ctx.trace || ctx.retry) {
      req.deliveryTrace = ctx.trace
      deliveryEvent('request', { retry: ctx.retry }, ctx)
      res.once('close', () => deliveryEvent('response', { status: res.headersSent ? res.statusCode : 0, clientClosed: !res.headersSent, finished: res.writableFinished, type: res.getHeader('content-type')?.split(';')[0] }, ctx))
      return playback.run(ctx, () => handle(req, res))
    }
  }
  if (testListen && !testListen.realAudioRoute && url.pathname === '/yt-audio') {
    if (!ytId || !/^[A-Za-z0-9_-]{11}$/.test(ytId) || url.searchParams.getAll('ytId').length !== 1) return json(res, 400, {})
    const key = 'video.' + Buffer.from(ytId).toString('hex')
    const base = path.join(audioCacheDir(), 'yt', key)
    return sendPublishedAudio(req, res, url, key, base + (fs.existsSync(base + '.webm') ? '.webm' : '.m4a'))
  }
  if (url.pathname.startsWith('/yt-') && ytId !== null &&
      (!/^[A-Za-z0-9_-]{11}$/.test(ytId) || url.searchParams.getAll('ytId').length !== 1)) {
    return json(res, 400, {error:'invalid ytId'})
  }

  // --- отладочный лог запросов (HUB_DEBUG=1) ---
  if (process.env.HUB_DEBUG && req !== catalogTickRequest) {
    const t0 = Date.now()
    res.on('finish', () => {
      try {
        fs.appendFileSync(path.join(DATA_DIR, 'tmp', 'hub-req.log'),
          `${new Date().toISOString()} ${req.method} ${req.url} origin=${req.headers.origin || '-'} -> ${res.statusCode} ${Date.now() - t0}ms` + String.fromCharCode(10))
      } catch { /* лог не критичен */ }
    })
  }
  // --- CORS preflight: webview Tauri шлёт OPTIONS перед JSON-POST ---
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, HEAD, POST, PUT, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, X-Hub-Token, Range, Accept, Authorization',
      'Access-Control-Max-Age': '86400',
    })
    return res.end()
  }
  // --- индекс артистов каталога: разбор коллабораций, история, библиотека ---
  const ARTIST_SPLIT = /\s*(?:,|&|\/|\bfeat\.?\b|\bft\.?\b|\bvs\.?\b|\bx\b|\bwith\b)\s*/i
  // Кэш артистов — на globalThis. Тело обработчика выполняется заново на каждый
  // запрос, поэтому локальный let здесь не кэширует ничего: /artists заново собирал
  // 4705 строк каталога + историю + Navidrome на каждое открытие (~180 мс).
  const artistIndexCache = (globalThis.__artistIndexCache ||= { at: 0, list: [] })
  // Фоновая сборка профиля: онбординг не ждёт эмбеддинги.
  // Состояние фоновой сборки — в globalThis: тело обработчика выполняется заново на каждый
  // запрос, локальные let умирают вместе с ним, а фон живёт дольше.
  const onbJobEmpty = () => ({ running: false, done: 0, total: 0, artists: 0, evidence: 0, saved: false, error: '', ts: 0 })
  // Русское имя и латинский псевдоним — это один артист: сравниваем через транслит.
  const RU_TRANSLIT = { а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 'c', ч: 'ch', ш: 'sh', щ: 'sch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya' }
  function translitRu(text) {
    let out = ''
    for (const ch of String(text || '').toLowerCase()) out += (RU_TRANSLIT[ch] !== undefined ? RU_TRANSLIT[ch] : ch)
    return out.replace(/[^a-z0-9]+/g, '')
  }
  /** Одно и то же имя в двух алфавитах: «скриптонит» ~ «skryptonite». */
  function sameArtist(a, b) {
    const la = String(a || '').toLowerCase().trim()
    const lb = String(b || '').toLowerCase().trim()
    if (!la || !lb) return false
    if (la === lb) return true
    const ta = translitRu(la)
    const tb = translitRu(lb)
    if (!ta || !tb) return false
    if (ta === tb) return true
    return ta.length >= 4 && tb.length >= 4 && editDistanceAtMost(ta, tb, 2) <= 2
  }
  function artistTokens(raw) {
    return String(raw || '').split(ARTIST_SPLIT).map((t) => t.trim()).filter((t) => t.length >= 2)
  }
  /** Индекс артистов: каталог + история прослушиваний + библиотека Navidrome (там русские). */
  async function buildArtistIndex() {
    const cached = artistIndexCache
    if (cached.at && Date.now() - cached.at < 5 * 60 * 1000) return cached.list
    const counts = new Map()
    const bump = (raw, delta, source) => {
      for (const token of artistTokens(raw)) {
        const key = token.toLowerCase()
        const cur = counts.get(key)
        if (cur) { cur.count += delta; if (source && cur.sources.indexOf(source) < 0) cur.sources.push(source) }
        else counts.set(key, { name: token, count: delta, sources: source ? [source] : [] })
      }
    }
    try {
      const db = getCatalog()
      if (db) {
        const rows = db.prepare('select artist from tracks').all()
        for (const row of rows) bump(row.artist, 1, 'catalog')
      }
    } catch (e) { console.error('artists catalog:', String(e && e.message || e)) }
    try {
      const hist = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'history.json'), 'utf8'))
      if (Array.isArray(hist)) for (const h of hist) bump(h && h.artist, 1, 'history')
    } catch (e) { console.error('artists history:', String(e && e.message || e)) }
    try {
      const ndBase = process.env.NAVI_BASE || 'http://127.0.0.1:4533/rest'
      const ndAuth = C.navidrome.query
      const j = await ndRestJson(ndBase, ndAuth, '/getArtists?')
      const idx = (((j['subsonic-response'] || {}).artists || {}).index) || []
      for (const group of idx) {
        for (const a of (group.artist || [])) bump(a && a.name, Math.max(1, Number(a.albumCount) || 1), 'library')
      }
    } catch (e) { console.error('artists library:', String(e && e.message || e)) }
    const list = [...counts.values()]
    // Мутируем, а не переназначаем: объект живёт на globalThis.
    artistIndexCache.at = Date.now()
    artistIndexCache.list = list
    return list
  }
  // --- векторы библиотеки для профиля вкуса: эмбеддер 8090 + кэш ---
  const LIB_VECTORS_FILE = path.join(DATA_DIR, 'library-vectors.json')
  // Тоже на globalThis: файл 1.5 МБ, а перечитывался он на каждый запрос
  // (/mix, /wave, /taste, /onboarding) — 5 мс чтения + 3 мс parse впустую.
  const libVectorsBox = (globalThis.__libVectors ||= { data: null, stamp: '' })
  function loadLibVectors() {
    let stamp = 'missing'
    try {
      const st = fs.statSync(LIB_VECTORS_FILE)
      stamp = `${st.mtimeMs}:${st.size}`
    } catch { /* файла ещё нет */ }
    if (libVectorsBox.data && libVectorsBox.stamp === stamp) return libVectorsBox.data
    try {
      const j = JSON.parse(fs.readFileSync(LIB_VECTORS_FILE, 'utf8'))
      libVectorsBox.data = j && typeof j === 'object' ? j : {}
      libVectorsBox.stamp = stamp
    } catch (e) {
      // Битый файл — не молчим: без этой строки микс и волна просто станут пустыми
      // без следа в логах, и причину не найти.
      console.error('library-vectors read:', String((e && e.message) || e))
      // Битый файл не перечитываем на каждый запрос; новый mtime сбросит кэш.
      libVectorsBox.data = {}
      libVectorsBox.stamp = stamp
    }
    return libVectorsBox.data
  }
  /**
   * Имена файлов библиотеки на диске — то, что реально есть у человека сейчас.
   *
   * Нужно, чтобы отсеять векторы удалённых треков: library-vectors.json —
   * накопительный кэш, и 47 из 149 записей указывают в пустоту. Без этого
   * профиль холодного старта смешивает хардтекк с русским роком, которого на
   * диске уже нет (замер: топ выдачи уезжал в Lil Peep и BRANYA).
   *
   * Кэш на 30 с: обход 50 файлов дешёвый, но зовётся он на каждую волну.
   */
  const libFilesBox = (globalThis.__libFiles ||= { at: 0, list: [] })
  function libraryFileNames() {
    if (libFilesBox.at && Date.now() - libFilesBox.at < 30 * 1000) return libFilesBox.list
    const out = []
    const walk = (dir) => {
      let entries = []
      try { entries = fs.readdirSync(dir, { withFileTypes: true }) } catch { return }
      for (const e of entries) {
        const full = path.join(dir, e.name)
        if (e.isDirectory()) walk(full)
        else if (/\.(mp3|flac|m4a|ogg|opus|wav)$/i.test(e.name)) out.push(e.name)
      }
    }
    try { walk(cfg().paths.library) } catch { /* библиотеки нет — пустой список */ }
    libFilesBox.at = Date.now()
    libFilesBox.list = out
    return out
  }

  /**
   * Кэш векторов библиотеки: 1.6 МБ JSON, атомарно через tmp+rename.
   *
   * Оборванная запись раньше оставляла битый JSON и убивала ВСЕ векторы
   * библиотеки — восстановить их можно только повторным эмбеддингом, поэтому
   * атомарность здесь важнее скорости.
   *
   * Скорость, впрочем, тоже была проблемой: функция вызывалась после каждого
   * досчитанного вектора, то есть 40 прогретых треков давали 40 синхронных
   * writeFileSync по 1.6 МБ в event loop. Теперь вызов только взводит таймер,
   * а пишем один раз — через LIB_SAVE_DEBOUNCE_MS тишины. Несохранённое
   * дописывается на выходе процесса, так что векторы не теряются.
   */
  const LIB_SAVE_DEBOUNCE_MS = 3000
  // На globalThis: иначе каждый запрос создавал свой дебаунсер, свой таймер
  // и по три слушателя process.on — дедупликация записи работала только
  // внутри одного запроса, а с ~11-го запроса сыпался
  // MaxListenersExceededWarning и рос массив слушателей без границы.
  const libVectorsSave = (globalThis.__libVectorsSave ||= createDebouncedSave(() => {
    try {
      fs.mkdirSync(path.dirname(LIB_VECTORS_FILE), { recursive: true })
      const tmp = LIB_VECTORS_FILE + '.tmp'
      fs.writeFileSync(tmp, JSON.stringify(loadLibVectors()))
      fs.renameSync(tmp, LIB_VECTORS_FILE)
    } catch (e) { console.error('library-vectors save:', String((e && e.message) || e)) }
  }, { ms: LIB_SAVE_DEBOUNCE_MS }))
  const saveLibVectors = () => libVectorsSave.schedule()
  if (!globalThis.__libVectorsHooked) {
    globalThis.__libVectorsHooked = true
    process.on('exit', () => { libVectorsSave.flush() })
    for (const sig of ['SIGINT', 'SIGTERM']) {
      process.on(sig, () => { libVectorsSave.flush(); process.exit(0) })
    }
  }
  /**
   * Микс дня: пул — только файлы с диска (у них есть 512-мерный вектор в library-vectors),
   * профиль — из каталога, чтобы evidence сходился с /wave. Если локальных треков меньше
   * лимита, добираем каталогом: рейл не должен выглядеть пустым на маленькой библиотеке.
   */
  /**
   * Индекс локальных треков: только реальные файлы с диска, векторы центрированы
   * тем же средним, что строки матрицы каталога. Без центрирования косинусы
   * профиля и кандидатов считались бы в разных пространствах.
   *
   * Вынесено из localMix, потому что теперь нужно и волне: у владельца 8 из 10
   * любимых треков живут только на диске, и волна из одного каталога не отдаст
   * их никогда.
   */
  async function localIndex() {
    const db = getCatalog()
    if (!db) return { db: null, m: null, index: {}, size: 0 }
    const m = matrixFor(db)
    const cache = loadLibVectors()
    // Что реально есть на диске: только songId из Navidrome. В кэше лежат ещё
    // artist|title-алиасы (для матчинга событий) и векторы онлайн-треков (it:/yt:) —
    // без этого фильтра в выдачу попадали треки, которых нет в библиотеке,
    // и они играли только через yt-dlp. Плюс устаревшие songId удалённых файлов.
    let map = null
    try { map = await navidromeSongMap(0) } catch { map = null }
    const memo = (globalThis.__localIndex ||= { m: null, cache: null, map: null, value: null })
    const cachedMap = map || ndCache.map || null
    if (memo.value && memo.m === m && memo.cache === cache && memo.map === cachedMap) return memo.value
    // Карты ещё нет — ждём коротко, чтобы холодный /mix не остался без локальных.
    if (!map) { try { map = await navidromeSongMap(400) } catch { map = null } }
    const index = {}
    for (const [key, e] of Object.entries(cache)) {
      if (!e || !Array.isArray(e.vec) || e.vec.length !== m.dim) continue
      if (key.startsWith('it:') || key.startsWith('yt:')) continue
      if (!e.artist || !e.title) continue
      const k = trackKey(e.artist, e.title)
      if (k === '|' || index[k]) continue
      // Что реально есть на диске, решает ЖИВОЙ Navidrome по artist+title.
      // Ключ кэша — songId на момент эмбеддинга, и он протухает при
      // пересканировании: сверка по нему давала 0 совпадений из 151, и
      // локальные треки не попадали в волну вообще.
      const songId = navSongIdOf(e.artist, e.title, map)
      if (!songId) continue
      const raw = Float32Array.from(e.vec)
      index[k] = { key: k, artist: e.artist, title: e.title, songId, v: centerVector(m, raw) || raw }
    }
    const value = { db, m, cache, index, size: Object.keys(index).length }
    memo.m = m; memo.cache = cache; memo.map = map; memo.value = value
    return value
  }

  async function localMix(events, limit, { allowCatalog = true } = {}) {
    const { db, m, cache, index, size } = await localIndex()
    if (!db || !size) return { ready: false, evidence: 0, results: [], source: 'local' }
    // Профиль — из каталога: 84 события матчатся в 4705 треков, а не в 49 локальных.
    // seedVecs: векторы треков вне каталога (SoundCloud). Без них прослушивание
    // SC-трека не влияло на профиль — событие есть, вектора не находилось.
    const built = localSessionProfile(db, events, cache)
    const profile = built.vec ? { v: centerVector(m, built.vec) || built.vec, evidence: built.evidence } : null
    const mix = rankMix({
      events,
      features: index,
      dislikes: readDislikes(),
      now: Date.now(),
      limit,
      profile,
      // Один и тот же порядок в течение суток, другой — завтра.
      // Локальная дата, а не UTC: в UTC+4 микс менялся бы в 4 утра, а не в полночь.
      daySalt: localDateKey(),
    })
    let results = mix.results
    // Добор: локальных не хватило — берём каталог, исключая уже выбранное и услышанное.
    if (allowCatalog && results.length < limit && built.vec) {
      const taken = new Set(results.map((r) => trackKey(r.artist, r.title)))
      try {
        const extra = rankCatalog(db, {
          profile: { vec: built.vec, evidence: built.evidence },
          limit: limit - results.length,
          excludeIds: heardIds(db, events, 14),
        })
        for (const row of extra) {
          if (results.length >= limit) break
          if (taken.has(trackKey(row.artist, row.title))) continue
          taken.add(trackKey(row.artist, row.title))
          // catalogItem даёт id 'cat:N' и превью — без него доборный трек нельзя
          // ни задизлайкать, ни узнать на клиенте.
          results = results.concat([catalogItem(row)])
        }
      } catch { /* каталог не отдал добор — остаёмся на локальных */ }
    }
    return { ready: mix.ready, evidence: mix.evidence, threshold: READY_EVIDENCE, results, source: 'local', localPool: size }
  }
  /**
   * Кандидаты из локальной библиотеки, отсортированные по близости к профилю.
   *
   * Зачем волне: каталог на 92% английский и в целом про другое. Человек, у
   * которого любимое живёт на диске, из каталога это любимое не получит никогда —
   * профиль его видит (векторы есть), а выдать нечего.
   *
   * Фильтры те же, что у каталога: не повторять услышанное за окно, не отдавать
   * дизлайкнутое, не больше perArtist треков одного артиста.
   */
  function localSessionProfile(db, events, libVectors, now = Date.now()) {
    const opts = { libVectors, seedVectors: seedVecs, now }
    const built = buildProfile(db, eventsWithDislikes(events), opts)
    const recentEvents = sessionEvents(events, now)
    if (built?.vec && recentEvents.length) {
      const session = sessionState(sessionRows(db, recentEvents, opts), now)
      if (session.active) return blendSession(built, session)
    }
    return built
  }

  async function localWaveCandidates(events, { limit = 12, perArtist = 2, heardDays = RECENT_DAYS, taste = null } = {}) {
    const { db, m, index, size, cache } = await localIndex()
    if (!db || !size) return []
    const now = Date.now()
    const built = taste ? null : localSessionProfile(db, events, cache, now)
    if (!taste && !built?.vec) return []
    // Профиль центрируем той же границей, что rankCatalog: матрица центрирована.
    const pv = built?.vec && (centerVector(m, built.vec) || built.vec)
    const badTracks = dislikedTracks(events, readDislikes())
    const pens = skipPenalties(events, now)
    const all = []
    for (const row of Object.values(index)) {
      if (badTracks.has(row.key)) continue
      let sim
      if (taste) {
        if (taste.saved?.has(playlistTrackKey(row))) continue
        // For personal insertions trust only the vector of this exact file,
        // not a same-name legacy cache entry that may be another recording.
        const entry = cache[row.songId]
        if (!entry?.vec || entry.vec.length !== m.dim || waveRecordingKey(entry) !== waveRecordingKey(row)) continue
        const vec = centerVector(m, entry.vec) || entry.vec
        sim = -Infinity
        for (const { vec: axis, minimum } of taste.windows) {
          const fit = cosine(axis, vec)
          if (fit >= minimum) sim = Math.max(sim, fit)
        }
        if (!Number.isFinite(sim)) continue
      } else sim = cosine(pv, row.v)
      all.push({ ...row, sim: sim - (pens.get(row.key) || 0) })
    }
    // По убыванию близости: библиотека маленькая, сортировка дешёвая.
    all.sort((a, b) => b.sim - a.sim)
    const ordered = deferSkipped(all, events, now)

    const pick = (days) => {
      // days = 0 — фильтр услышанного снят (только дизлайки остаются в силе).
      const recent = days > 0 ? listenedRecently(events, Date.now(), days) : null
      const out = []
      const usedArtist = new Map()
      for (const r of ordered) {
        if (out.length >= limit) break
        if (recent && recent.has(r.key)) continue
        const a = normStr(String(r.artist || '').split(',')[0])
        const n = a ? (usedArtist.get(a) || 0) : 0
        if (a && n >= perArtist) continue
        if (a) usedArtist.set(a, n + 1)
        out.push(r)
      }
      return out
    }

    // Та же лестница, что у каталога (wave-ladder: 14 → 7 → 0), иначе выходит
    // несправедливо: каталог на пустом пуле расширяется, а библиотека нет.
    // На живых данных это било больно — библиотека 105 треков, и все любимые
    // (astxr, hyuk, DJ XS, VELER) оказывались исключены окном 14 дней, хотя
    // каталог в это время спокойно отдавал своё. Первый шаг, давший результат,
    // и возвращаем; пусто на всех — значит локальных предложить нечего.
    for (const days of [heardDays, 7, 0]) {
      const got = pick(days)
      if (got.length) return got
    }
    return []
  }

  /** Доля библиотеки в волне. Правила и потолок — в wave-local.mjs, там же тесты. */
  function waveLocalShare(url) {
    return parseLocalShare(url.searchParams.get('local'), Number(process.env.WAVE_LOCAL_SHARE || 0.25))
  }

  /**
   * Подмешать библиотеку в готовую волну, не ломая порядок каталога.
   *
   * Слоты заменяются равномерно по всей длине, а не ставятся в начало: первый
   * трек остаётся самым точным попаданием каталога, иначе волна начиналась бы
   * с «того, что у меня и так есть». Доля считается от длины выдачи, поэтому
   * догрузка на 40 треков получит вдвое больше локальных, чем волна на 20.
   */
  async function mergeLocalIntoWave(list, { events, share, navMap, excluded = null, heardDays = RECENT_DAYS, keep = 1, taste = null, protect = null }) {
    const rows = Array.isArray(list) ? list : []
    if (rows.length <= keep || !(share > 0)) return { results: rows, added: 0 }
    const want = Math.round(rows.length * share)
    if (want <= 0) return { results: rows, added: 0 }
    // Берём с запасом: часть кандидатов уже может стоять в выдаче каталога.
    let cands = []
    try { cands = await localWaveCandidates(events, { limit: want * 3, heardDays, taste }) } catch { return { results: rows, added: 0 } }
    if (!cands.length) return { results: rows, added: 0 }
    const picked = pickLocalCandidates(cands, {
      count: want,
      perArtist: 2,
      // Ключ кандидата — id файла в Navidrome, а taken и ?exclude= собраны из
      // artist|title. Без keyOf сверка не срабатывала ни разу, и при догрузке
      // локальный трек приезжал второй раз (на живой волне — 7 повторов).
      keyOf: (r) => waveKeyOf(r.artist, r.title),
      taken: new Set(rows.map((r) => waveKeyOf(r.artist, r.title))),
      // Догрузка: фронт присылает ?exclude=artist|title, и локальный трек,
      // который уже в очереди, не должен приехать второй раз. Модуль зовёт это
      // bad (он же держит дизлайки) — семантика одна: «не брать этот ключ».
      bad: excluded || null,
    })
    if (!picked.length) return { results: rows, added: 0 }
    return mergeLocalInto(rows, picked, (c) => {
      const item = localItem(c, navMap)
      // Причина честная: человек видит, что трек не из фонда, а с диска.
      // Без этого поля карточка молчит, и источник непонятен.
      item.reason = 'из твоей библиотеки'
      // Близость к профилю — тем же полем, что у каталога: фронт показывает по нему
      // «почему этот трек», и локальный трек не должен выпадать из этого ряда.
      item.score = Math.round(c.sim * 1000) / 1000
      // Объяснение и для локального: раньше волна давала его только каталогу,
      // и на диске-треках кнопка «почему» просто не появлялась. plays: null —
      // истории под рукой нет, выдумывать «ещё не играл» нельзя.
      item.why = buildWhy({ sim: c.sim, plays: null })
      return item
    }, keep, { protect })
  }

  /**
   * Векторы треков выбранных артистов из библиотеки Navidrome.
   * @returns {Promise<Map<string, {vecs: Float32Array[]}>>} ключ — имя в нижнем регистре
   */
  async function libraryArtistVectors(names, onStep = null) {
    const out = new Map()
    const wanted = [...new Set((names || []).map((n) => String(n || '').toLowerCase().trim()).filter(Boolean))]
    if (!wanted.length) return out
    const ndBase = process.env.NAVI_BASE || 'http://127.0.0.1:4533/rest'
    const ndAuth = C.navidrome.query
    const cache = loadLibVectors()
    // Бюджет: онбординг ждёт ответа (Rust-прокси режет на 30 с), поэтому новые эмбеддинги ограничены.
    // Сборка идёт в фоне (запрос уже отвечен), поэтому ждать можно дольше: холодный старт модели ~15 с.
    const deadline = Date.now() + 120000
    let dirty = false
    for (let wi = 0; wi < wanted.length; wi += 1) {
      const want = wanted[wi]
      if (onStep) onStep(wi, wanted.length)
      // В онбординге артист может прийти строкой кредита («ViRxSdz, ISAXV,
      // BX3VV»). Ищем по первому имени и сверяем любой из составляющих:
      // иначе iTunes по полной строке часто пуст, и выбранный артист
      // молча выпадал из профиля.
      const wantedTokens = artistTokens(want)
      const query = wantedTokens[0] || want
      // Точное совпадение имени или транслита; опечатка на одну букву
      // допускается только у длинных имён. Иначе «Maskid» ловит MADKID.
      const normName = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
        .toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')
      const sameCredit = (a, b) => {
        const na = normName(a), nb = normName(b)
        if (!na || !nb) return false
        if (na === nb) return true
        const ta = translitRu(na), tb = translitRu(nb)
        if (ta && ta === tb) return true
        return ta.length >= 8 && tb.length >= 8 && editDistanceAtMost(ta, tb, 1) <= 1
      }
      const creditMatches = (artist) => {
        const got = artistTokens(artist)
        return wantedTokens.some((w) => got.some((t) => sameCredit(t, w)))
      }
      let songs = []
      try {
        const j = await ndRestJson(ndBase, ndAuth, '/search3?query=' + encodeURIComponent(query) + '&songCount=25&artistCount=0&albumCount=0')
        songs = (((j['subsonic-response'] || {}).searchResult3 || {}).song) || []
      } catch (e) {
        console.error('library vectors search:', String((e && e.message) || e))
        continue
      }
      const vecs = []
      const pushCached = (key, song) => {
        const hit = cache[key]
        if (!hit || !Array.isArray(hit.vec) || !hit.vec.length) return false
        vecs.push(Float32Array.from(hit.vec))
        return true
      }
      for (const song of songs) {
        if (!song || !song.id) continue
        if (!creditMatches(song.artist)) continue
        const hit = cache[song.id]
        if (hit && Array.isArray(hit.vec) && hit.vec.length) { vecs.push(Float32Array.from(hit.vec)); continue }
        if (vecs.length >= 8 || Date.now() > deadline) break
        try {
          const src = ndBase + '/stream?id=' + encodeURIComponent(song.id) + '&' + ndAuth
          const vec = await embedTrackUrl(src)
          vecs.push(vec)
          cache[song.id] = { vec: Array.from(vec), artist: song.artist || '', title: song.title || '' }
          dirty = true
        } catch (e) {
          console.error('library vectors embed:', song.id, String((e && e.message) || e))
        }
      }
      // Библиотека пуста или бедна — добираем превью из iTunes (онлайн), кэш тот же файл.
      if (vecs.length < 3 && Date.now() < deadline) {
        try {
          const tracks = await itunesSearch(query, 10)
          let fresh = 0
          for (const t of tracks) {
            if (!t || !t.preview) continue
            if (!creditMatches(t.artist)) continue
            const key = 'it:' + t.id
            if (pushCached(key, t)) continue
            if (vecs.length >= 8 || fresh >= 3 || Date.now() > deadline) break
            try {
              // Python-эмбеддер не тянет TLS mzstatic напрямую — отдаём превью через свой /audio.
              const vec = await embedTrackUrl('http://127.0.0.1:' + PORT + '/audio?noMark=1&u=' + encodeURIComponent(t.preview))
              vecs.push(vec)
              fresh += 1
              cache[key] = { vec: Array.from(vec), artist: t.artist || '', title: t.title || '', src: 'itunes' }
              dirty = true
            } catch (e) {
              console.error('library vectors embed itunes:', t.id, String((e && e.message) || e))
            }
          }
        } catch (e) {
          console.error('library vectors itunes search:', String((e && e.message) || e))
        }
      }
      if (vecs.length) out.set(want, { vecs })
    }
    if (onStep) onStep(wanted.length, wanted.length)
    if (dirty) saveLibVectors()
    return out
  }
  /**
   * Векторы жанров из сети: когда каталога нет (новый пользователь), плитки стилей
   * не из чего строить. Берём превью по названию жанра из iTunes и считаем эмбеддинги.
   * Кэш тот же, что у библиотеки — повторно не качаем.
   */
  async function styleVectors(tags, onStep = null) {
    const out = new Map()
    const wanted = [...new Set((tags || []).map((t) => String(t || '').trim().toLowerCase()).filter(Boolean))]
    if (!wanted.length) return out
    const cache = loadLibVectors()
    const deadline = Date.now() + 90000
    let dirty = false
    for (let ti = 0; ti < wanted.length; ti += 1) {
      const tag = wanted[ti]
      if (onStep) onStep(ti, wanted.length)
      if (Date.now() > deadline) break
      const vecs = []
      try {
        const tracks = await itunesSearch(tag, 8)
        for (const t of tracks) {
          if (!t || !t.preview) continue
          if (vecs.length >= 4 || Date.now() > deadline) break
          const key = 'it:' + t.id
          const hit = cache[key]
          if (hit && Array.isArray(hit.vec) && hit.vec.length) { vecs.push(Float32Array.from(hit.vec)); continue }
          try {
            const vec = await embedTrackUrl('http://127.0.0.1:' + PORT + '/audio?noMark=1&u=' + encodeURIComponent(t.preview))
            vecs.push(vec)
            cache[key] = { vec: Array.from(vec), artist: t.artist || '', title: t.title || '', src: 'itunes', tag }
            dirty = true
          } catch { /* один трек не считается — не беда */ }
        }
      } catch (e) { console.error('style vectors:', tag, String((e && e.message) || e)) }
      if (vecs.length) out.set(tag, { vecs, tracks: vecs.length })
    }
    if (dirty) saveLibVectors()
    return out
  }

  /**
   * Досчёт вектора локального трека в фоне: прослушал файл из PC-загрузки/импорта Яндекса —
   * эмбеддинг кладётся в кэш, и следующие волны уже учитывают это прослушивание.
   */
  const libWarming = (globalThis.__libWarming ||= new Set())
  async function warmLibraryVector(songId, artist, title) {
    const id = String(songId || '').trim()
    if (!id) return
    const cache = loadLibVectors()
    if (cache[id]) return
    if (libWarming.has(id)) return
    libWarming.add(id)
    try {
      const ndBase = process.env.NAVI_BASE || 'http://127.0.0.1:4533/rest'
      const ndAuth = C.navidrome.query
      const src = ndBase + '/stream?id=' + encodeURIComponent(id) + '&' + ndAuth
      const vec = await embedTrackUrl(src)
      cache[id] = { vec: Array.from(vec), artist: String(artist || ''), title: String(title || '') }
      saveLibVectors()
    } catch (e) {
      console.error('library vector warm:', id, String((e && e.message) || e))
    } finally {
      libWarming.delete(id)
    }
  }
  /**
   * Вектор трека, которого нет в библиотеке (волна из каталога и интернета).
   * Кладём в тот же кэш по ключу artist|title — collectEvents ищет именно так.
   * Без этого лайки и дизлайки интернет-треков терялись: у них нет songId.
   */
  const trackWarming = (globalThis.__trackWarming ||= new Set())
  async function warmTrackVector(artist, title) {
    const a = String(artist || '').trim()
    const t = String(title || '').trim()
    if (!a || !t) return
    const cacheKey = 'yt:' + (a + '|' + t).toLowerCase().replace(/\s+/g, ' ')
    if (trackWarming.has(cacheKey)) return
    const cache = loadLibVectors()
    if (cache[cacheKey]) return
    trackWarming.add(cacheKey)
    try {
      const hit = await resolveSeedVector(a, t)
      if (!hit || !hit.vec) return
      cache[cacheKey] = { vec: hit.vec, artist: a, title: t }
      saveLibVectors()
    } catch (e) {
      console.error('track vector warm:', a, '-', t, String((e && e.message) || e))
    } finally {
      trackWarming.delete(cacheKey)
    }
  }
  /** Сборка профиля онбординга в фоне: ответ отдаём сразу, векторы — по прогрессу. */
  function startOnboardingProfile(db, choice, requestId) {
    const wanted = Array.isArray(choice.artists) ? choice.artists : []
    const job = { requestId, running: true, done: 0, total: wanted.length, artists: 0, evidence: 0, saved: false, error: '', ts: Date.now() }
    globalThis.__onbJob = job
    ;(async () => {
      try {
        // Артист уже есть в комплектном/локальном каталоге — его векторы уже
        // посчитаны. Не тратим минуты на iTunes-превью ради того же сигнала.
        let covered = 0
        let missing = wanted
        try {
          const known = new Set()
          for (const row of (db ? listWithVectors(db) : [])) {
            for (const part of artistNameParts(row.artist)) known.add(String(part || '').toLowerCase().trim())
          }
          // У выбранного артиста может быть строка кредита («Hardx, NX!ZE»):
          // он уже в каталоге, если совпадает хотя бы одно имя из состава.
          missing = wanted.filter((name) => !artistNameParts(name).some((part) => known.has(part)))
          covered = wanted.length - missing.length
        } catch { /* каталог недоступен — доберём всех артистов через сеть */ }
        job.done = covered
        const extras = await libraryArtistVectors(missing, (n) => { job.done = covered + n })
        // Жанры: если в каталоге их нет (новый пользователь), берём векторы из сети.
        let styleExtras = null
        try {
          const tags = resolveChoiceTags(db, choice)
          const missing = tags.filter((t) => {
            try { return !styleProfile(db, [t], 0) } catch { return true }
          })
          if (missing.length) styleExtras = await styleVectors(missing)
        } catch (e) { console.error('onboarding style extras:', String((e && e.message) || e)) }
        let p = buildOnboardingProfile(db, choice, { artistExtras: extras, styleExtras })
        // Плейлисты пользователя — полноценный сигнал холодного старта, даже если
        // он ничего не выбрал руками, а только подключил Яндекс Музыку.
        if (!(p && p.vec)) {
          try { p = playlistTasteProfile(currentPlaylistTaste(db)) || p } catch { /* плейлисты недоступны — остаётся ручной выбор */ }
        }
        if (job !== globalThis.__onbJob) return
        if (p && p.vec) {
          saveProfile(path.join(DATA_DIR, 'taste-onboarding.json'), p)
          saveChoice(path.join(DATA_DIR, 'onboarding.json'), choice)
        }
        job.artists = p.artists || 0
        job.evidence = p.evidence || 0
        job.saved = Boolean(p && p.vec)
      } catch (e) {
        job.error = String((e && e.message) || e).slice(0, 200)
      } finally {
        job.running = false
        job.ts = Date.now()
      }
    })()
  }
  function editDistanceAtMost(a, b, max) {
    if (Math.abs(a.length - b.length) > max) return max + 1
    const prev = new Array(b.length + 1)
    const cur = new Array(b.length + 1)
    for (let j = 0; j <= b.length; j++) prev[j] = j
    for (let i = 1; i <= a.length; i++) {
      cur[0] = i
      let best = cur[0]
      for (let j = 1; j <= b.length; j++) {
        const cost = a[i - 1] === b[j - 1] ? 0 : 1
        cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost)
        if (cur[j] < best) best = cur[j]
      }
      if (best > max) return max + 1
      for (let j = 0; j <= b.length; j++) prev[j] = cur[j]
    }
    return prev[b.length]
  }
  /** 120 — точное, 100 — префикс, 85 — начало слова, 65 — подстрока, 45.. — опечатка. */
  function scoreArtist(name, q) {
    const low = String(name || "").toLowerCase()
    if (!low || !q) return 0
    if (low === q) return 120
    if (low.startsWith(q)) return 100
    if (low.split(/[\s\-_.]+/).some((w) => w.startsWith(q))) return 85
    if (low.includes(q)) return 65
    // Опечатку ищем только внутри одного алфавита и почти вплотную:
    // иначе «сплин» находит «АДЛИН», а «кино» — сольников.
    const script = (t) => (/[а-яё]/.test(t) ? 'ru' : 'en')
    if (q.length >= 4 && script(low) === script(q)) {
      const budget = q.length < 8 ? 1 : 2
      const d = editDistanceAtMost(low.slice(0, q.length), q, budget)
      if (d <= budget) return 46 - d * 5
    }
    return 0
  }
  // --- обложки плейлистов: своя от пользователя или последний добавленный трек ---
  const PL_COVERS_FILE = path.join(path.dirname(FEATURES), 'playlist-covers.json')
  function readPlCovers() { try { return JSON.parse(fs.readFileSync(PL_COVERS_FILE, 'utf8')) || {} } catch { return {} } }
  function writePlCovers(map) {
    try {
      fs.mkdirSync(path.dirname(PL_COVERS_FILE), { recursive: true })
      fs.writeFileSync(PL_COVERS_FILE, JSON.stringify(map, null, 1))
    } catch { /* обложка не критична */ }
  }

  // --- свои обложки треков: ключ = нормализованные artist|title ---
  const COVERS_DIR = path.join(path.dirname(FEATURES), 'covers')
  const TRACK_COVERS_FILE = path.join(path.dirname(FEATURES), 'track-covers.json')
  function readTrackCovers() { try { return JSON.parse(fs.readFileSync(TRACK_COVERS_FILE, 'utf8')) || {} } catch { return {} } }
  function writeTrackCovers(map) {
    try {
      fs.mkdirSync(path.dirname(TRACK_COVERS_FILE), { recursive: true })
      fs.writeFileSync(TRACK_COVERS_FILE, JSON.stringify(map, null, 1))
    } catch { /* обложки не критичны */ }
  }
  function coverKey(artist, title) {
    const norm = (x) => String(x || '').toLowerCase().replace(/ё/g, 'е').replace(/[^a-zа-я0-9]+/gi, ' ').trim()
    return norm(artist) + '|' + norm(title)
  }
  function coverUrlOf(fileName) {
    return 'http://127.0.0.1:' + PORT + '/track-cover/' + fileName
  }
  /** Накладывает свои обложки на список треков (не трогает позиции без обложки). */
  function applyTrackCovers(items) {
    const map = readTrackCovers()
    if (!Object.keys(map).length) return items
    return (items || []).map((it) => {
      const f = map[coverKey(it.artist, it.title)]
      return f ? { ...it, cover: coverUrlOf(f) } : it
    })
  }

  // Отдать файл своей обложки.
  if (url.pathname === '/import-art' && req.method === 'GET') {
    const id = normalizeSongId(url.searchParams.get('id'))
    if (id && !ndCache.songs) await navidromeSongMap()
    const buf = id && savedArtwork(C.paths.staging, ndCache.songs, id)
    const type = sniffImage(buf)
    if (!type) return json(res, 404, {error:'нет обложки'})
    res.writeHead(200, {'Content-Type':type, 'Cache-Control':'private, max-age=60'})
    return res.end(buf)
  }
  if (url.pathname.startsWith('/track-cover/')) {
    const name = path.basename(url.pathname.slice('/track-cover/'.length))
    try {
      const buf = fs.readFileSync(path.join(COVERS_DIR, name))
      res.writeHead(200, { 'Content-Type': sniffImage(buf) || 'image/jpeg', 'Cache-Control': 'public, max-age=31536000' })
      return res.end(buf)
    } catch { return json(res, 404, { error: 'нет обложки' }) }
  }

  // Карта своих обложек для клиента (нужна для треков из Navidrome).
  if (url.pathname === '/track-cover' && req.method === 'GET') {
    const map = readTrackCovers()
    const covers = {}
    for (const [k, f] of Object.entries(map)) covers[k] = coverUrlOf(f)
    return json(res, 200, { covers })
  }

  // Поставить свою обложку треку: POST {key|artist+title, dataUrl}. Без dataUrl — сброс.
  if (url.pathname === '/track-cover' && req.method === 'POST') {
    if (!originAllowed(req, url)) return json(res, 403, { error: 'origin запрещён' })
    let raw = ''
    req.on('data', (c) => { raw += c; if (raw.length > 8 * 1024 * 1024) req.destroy() })
    req.on('end', () => {
      try {
        const b = JSON.parse(raw || '{}')
        const key = b.key ? String(b.key) : coverKey(b.artist, b.title)
        if (!key || key === '|') return json(res, 400, { error: 'нужны artist и title' })
        const all = readTrackCovers()
        const dataUrl = String(b.dataUrl || '')
        if (!dataUrl) { delete all[key]; writeTrackCovers(all); return json(res, 200, { ok: true, cover: '' }) }
        const m = /^data:(image\/(png|jpeg|webp|gif));base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl)
        if (!m) return json(res, 400, { error: 'нужен png, jpeg, webp или gif' })
        const buf = Buffer.from(m[3], 'base64')
        if (buf.length < 256 || buf.length > 4 * 1024 * 1024) return json(res, 400, { error: 'размер 256 Б … 4 МБ' })
        const ext = m[2] === 'jpeg' ? 'jpg' : m[2]
        const name = crypto.createHash('sha1').update(buf).digest('hex').slice(0, 24) + '.' + ext
        fs.mkdirSync(COVERS_DIR, { recursive: true })
        fs.writeFileSync(path.join(COVERS_DIR, name), buf)
        all[key] = name
        writeTrackCovers(all)
        return json(res, 200, { ok: true, cover: coverUrlOf(name) })
      } catch (e) { return json(res, 400, { error: String(e.message || e).slice(0, 120) }) }
    })
    return
  }

  // Поставить свою обложку: POST {id, cover}. Пустой cover — сбросить, вернуть авто.
  if (url.pathname === '/playlist-cover' && req.method === 'POST') {
    if (!originAllowed(req, url)) return json(res, 403, { error: 'origin запрещён' })
    let raw = ''
    req.on('data', (c) => { raw += c; if (raw.length > 32768) req.destroy() })
    req.on('end', () => {
      try {
        const b = JSON.parse(raw || '{}')
        const id = String(b.id || '').trim()
        const cover = String(b.cover || '').trim()
        if (!id) return json(res, 400, { error: 'id обязателен' })
        if (cover && !/^https?:\/\//.test(cover)) return json(res, 400, { error: 'нужен http(s) URL' })
        const all = readPlCovers()
        if (cover) all[id] = cover
        else delete all[id]
        writePlCovers(all)
        try { globalThis.plCoverCache?.delete(id) } catch { /* ignore */ }
        return json(res, 200, { ok: true, cover: all[id] || '' })
      } catch (e) { return json(res, 400, { error: String(e.message || e).slice(0, 120) }) }
    })
    return
  }

  if (url.pathname === '/playlist-cover') {
    const plCoverCache = (globalThis.plCoverCache = globalThis.plCoverCache || new Map())
    const ndBase = process.env.NAVI_BASE || 'http://127.0.0.1:4533/rest'
    const ndAuth = C.navidrome.query
    const plKey = url.searchParams.get('liked') === '1' ? 'liked' : (url.searchParams.get('id') || '')
    const version = url.searchParams.get('v') || ''
    const plCached = plCoverCache.get(plKey)?.version === version ? plCoverCache.get(plKey) : null
    if (plCached && Date.now() - plCached.t < 30 * 60 * 1000) {
      res.writeHead(200, { 'Content-Type': plCached.type, 'Cache-Control': 'no-cache' })
      return res.end(plCached.buf)
    }
    try {
      // 1) обложка, которую поставил пользователь
      let target = readPlCovers()[plKey] || ''
      // 2) последний добавленный трек в Navidrome-плейлисте (или первый любимый)
      if (!target) {
        let coverId = ''
        if (plKey === 'liked') {
          const j = await ndRestJson(ndBase, ndAuth, '/getStarred2?')
          const songs = ((j['subsonic-response'] || {}).starred2 || {}).song || []
          coverId = (songs[0] && songs[0].coverArt) || ''
        } else if (plKey) {
          try {
            const j = await ndRestJson(ndBase, ndAuth, '/getPlaylist?id=' + encodeURIComponent(plKey))
            const pl = (j['subsonic-response'] || {}).playlist || {}
            const entries = pl.entry || []
            const last = entries[entries.length - 1]
            coverId = (last && last.coverArt) || pl.coverArt || ''
          } catch { /* плейлиста нет в Navidrome — он чисто каталожный */ }
        }
        if (coverId) target = ndBase + '/getCoverArt?size=200&id=' + encodeURIComponent(coverId) + '&' + ndAuth
      }
      // 3) чисто каталожный плейлист: обложка последнего добавленного трека
      if (!target && plKey && plKey !== 'liked') {
        const cp = getCatalogPlaylist(plKey)
        const tracks = cp?.tracks || []
        const last = tracks.find(t => t.id === cp.autoCoverId) || (cp?.ymSource || tracks[0]?.id?.startsWith('ym:') ? tracks[0] : tracks.at(-1))
        target = (last && (last.cover || last.cover_url)) || ''
        if (!target && last && last.id) {
          // Старые записи хранят пустой cover: спрашиваем каталог по id трека.
          try {
            const cd = getCatalog()
            const numId = Number(String(last.id).replace(/^cat:/, ''))
            const row = cd && Number.isFinite(numId) ? cd.prepare('SELECT cover_url FROM tracks WHERE id = ?').get(numId) : null
            if (row && row.cover_url) target = row.cover_url
          } catch { /* останется градиент с инициалами */ }
        }
      }
      if (!target) return json(res, 404, { error: 'no cover' })
      const got = await curlImage(target)
      if (!got) return json(res, 502, { error: 'upstream' })
      if (plCoverCache.size > 200) plCoverCache.delete(plCoverCache.keys().next().value)
      plCoverCache.set(plKey, { version, t: Date.now(), type: got.type, buf: got.buf })
      res.writeHead(200, { 'Content-Type': got.type, 'Cache-Control': 'no-cache' })
      return res.end(got.buf)
    } catch (e) {
      return json(res, 502, { error: String((e && e.message) || e).slice(0, 120) })
    }
  }
// вспомогательный запрос к Navidrome для обложек плейлистов
async function ndRestJson(base, auth, q) {
  const u = base + q + (q.includes('?') ? '&' : '?') + auth
  const r = await fetch(u, { signal: AbortSignal.timeout(8000) })
  return r.json()
}

  if (((req.method !== 'GET' && req.method !== 'HEAD') || MUTATING_GET.has(url.pathname)) && !originAllowed(req, url)) {
    return json(res, 403, { error: 'origin запрещён' })
  }

  // --- каталожные плейлисты: треки добавляются без скачивания ---
  if (url.pathname === '/catalog-playlists/yandex' && req.method === 'POST') {
    try {
      const pl = mergeYandex(await readJsonBody(req, 8 * 1024 * 1024))
      globalThis.plCoverCache?.delete(pl.id)
      // Новые треки без векторов: волна по плейлисту увидит их после фонового прогрева.
      // Ставим только флаг на globalThis: тело handle ниже инициализирует
      // локальные состояния запроса, поэтому запускать работника отсюда рано.
      try { (globalThis.__plWarmPending ||= new Set()).add(pl.id) } catch { /* не критично */ }
      return json(res, 200, {ok:true, added:pl.added, playlist:catalogPlaylistSummary(pl)})
    } catch (e) { return json(res, 400, {error:e.message}) }
  }
  if (profileActions.has(url.pathname)) {
    // Native loopback requests only. Never expose a combined user profile via CORS.
    if (req.method !== 'POST' || req.headers.origin || req.headers['sec-fetch-site'] ||
        !['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress)) {
      res.writeHead(403).end()
      return
    }
    if (schemaBlock) return json(res, 409, { error: 'Несовместимая версия профиля' })
    if (url.pathname === '/profile/begin') {
      try {
        const { grant, songs, lists } = await readJsonBody(req, 32 * 1024 * 1024)
        if (restoring || activeWrites) return json(res, 409, { error: 'Профиль занят' })
        if (typeof grant !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(grant)) return json(res, 400, {})
        const stage = path.join(DATA_DIR, `.mango-restore-${grant}.json`)
        const stat = fs.lstatSync(stage)
        if (!stat.isFile() || stat.nlink !== 1 || stat.size > 64 * 1024 * 1024) return json(res, 400, {})
        const { incoming, expected } = JSON.parse(fs.readFileSync(stage, 'utf8'))
        fs.unlinkSync(stage)
        const catalog = getCatalog()
        const file = playlistStorePath()
        if (!isDeepStrictEqual(snapshotHub(DATA_DIR, catalog, file), expected)) return json(res, 409, { error: 'Профиль изменился' })
        const profile = prepareHubRestore(incoming, catalog, new Map(songs), new Map(lists))
        const id = beginHubRestore(DATA_DIR, file, profile)
        const timeout = setTimeout(() => {
          if (restoring?.id !== id) return
          try { recoverHubRestore(DATA_DIR); restoring = null }
          catch { console.error('Не удалось вернуть профиль после тайм-аута') }
        }, 120000)
        timeout.unref()
        restoring = { id, timeout }
        res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
        res.end(JSON.stringify({ id, localLikes: profile.localLikes, localPlaylists: profile.localPlaylists }))
      } catch { return json(res, 409, { error: 'Не удалось подготовить замену профиля' }) }
      return
    }
    if (url.pathname === '/profile/commit' || url.pathname === '/profile/rollback') {
      try {
        const { id } = await readJsonBody(req, 128)
        if (!restoring || restoring.id !== id) return json(res, 409, {})
        if (url.pathname === '/profile/commit') finishHubRestore(DATA_DIR, id)
        else recoverHubRestore(DATA_DIR)
        clearTimeout(restoring.timeout)
        restoring = null
        globalThis.plCoverCache?.clear()
        return json(res, 200, { id, decision: hubRestoreDecision(DATA_DIR, id) })
      } catch { return json(res, 409, { error: 'Не удалось завершить восстановление' }) }
    }
    if (url.pathname === '/profile/decision') {
      let raw = ''
      for await (const chunk of req) {
        if (raw.length + chunk.length > 128) return json(res, 413, {})
        raw += chunk
      }
      let id
      try { id = JSON.parse(raw)?.id } catch { return json(res, 400, {}) }
      if (typeof id !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(id)) {
        return json(res, 400, {})
      }
      try {
        const decision = hubRestoreDecision(DATA_DIR, id)
        res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
        res.end(JSON.stringify({ id, decision }))
      } catch { json(res, 500, { error: 'Не удалось проверить журнал восстановления' }) }
      return
    }
    try {
      const data = JSON.stringify(snapshotHub(DATA_DIR, getCatalog(), playlistStorePath()))
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
      res.end(data)
    } catch {
      json(res, 500, { error: 'Не удалось прочитать данные профиля Hub' })
    }
    return
  }

  if (url.pathname === '/catalog-playlists') {
    return json(res, 200, { playlists: listCatalogPlaylists().map(catalogPlaylistSummary) })
  }

  // Порядок треков в плейлисте: Subsonic его не хранит, оверлей лежит на хабе.
  // Роут обязан стоять до /catalog-playlists/:id, иначе «order» уедет в id.
  if (url.pathname === '/catalog-playlists/order' && req.method === 'POST') {
    let raw = ''
    req.on('data', (c) => { raw += c; if (raw.length > 65536) req.destroy() })
    req.on('end', () => {
      try {
        const b = JSON.parse(raw || '{}')
        if (!b.playlistId) return json(res, 400, { error: 'нужен playlistId' })
        const pl = setCatalogOrder(String(b.playlistId), b.order || [], undefined, b.name || '')
        return json(res, 200, { ok: true, order: pl.order })
      } catch (e) { return json(res, 400, { error: String((e && e.message) || e).slice(0, 120) }) }
    })
    return
  }

  if (url.pathname === '/catalog-playlists/register' && req.method === 'POST') {
    try {
      const b = await readJsonBody(req)
      if (!b.id) return json(res, 400, { error: 'нужен id плейлиста Navidrome' })
      const pl = registerCatalogPlaylist(String(b.id), b.name || '')
      return json(res, 200, { ok: true, playlist: catalogPlaylistSummary(pl) })
    } catch (e) {
      return json(res, 400, { error: String((e && e.message) || e).slice(0, 120) })
    }
  }

  if (url.pathname === '/catalog-playlists/rename' && req.method === 'POST') {
    try {
      const b = await readJsonBody(req)
      const name = String(b.name || '').trim()
      if (!b.id || !name) return json(res, 400, { error: 'нужны id и name плейлиста' })
      const pl = renameCatalogPlaylist(String(b.id), name)
      if (!pl) return json(res, 404, { error: 'плейлист не найден' })
      return json(res, 200, { ok: true, playlist: catalogPlaylistSummary(pl) })
    } catch (e) {
      return json(res, 400, { error: String((e && e.message) || e).slice(0, 120) })
    }
  }

  if (url.pathname === '/catalog-playlists/track-delete' && req.method === 'POST') {
    let raw = ''
    req.on('data', (c) => { raw += c; if (raw.length > 16384) req.destroy() })
    req.on('end', () => {
      try {
        const b = JSON.parse(raw || '{}')
        const pl = removeCatalogTrack(b.playlistId, b.trackId)
        return json(res, 200, { ok: Boolean(pl), count: pl ? (pl.tracks || []).length : 0 })
      } catch (e) { return json(res, 400, { error: String(e.message || e).slice(0, 120) }) }
    })
    return
  }

  if (url.pathname === '/catalog-playlists/delete' && req.method === 'POST') {
    let raw = ''
    req.on('data', (c) => { raw += c; if (raw.length > 8192) req.destroy() })
    req.on('end', () => {
      try {
        const b = JSON.parse(raw || '{}')
        return json(res, 200, { ok: deleteCatalogPlaylist(b.id) })
      } catch (e) { return json(res, 400, { error: String(e.message || e).slice(0, 120) }) }
    })
    return
  }

  if (url.pathname.startsWith('/catalog-playlists/')) {
    const rest = url.pathname.slice('/catalog-playlists/'.length)
    const [rawId, tail] = rest.split('/')
    const plId = decodeURIComponent(rawId || '')
    if (!plId) return json(res, 400, { error: 'нет id' })
    const addingTrack = tail === 'tracks' && req.method === 'POST'
    if (addingTrack) {
      let raw = ''
      req.on('data', (c) => { raw += c; if (raw.length > 32768) req.destroy() })
      req.on('end', () => {
        try {
          const body = JSON.parse(raw || '{}')
          const track = body.track || body
          // Обложку и превью добираем из каталога: из поиска они могли прийти пустыми.
          if (track && track.id && !track.cover) {
            try {
              const cd = getCatalog()
              const numId = Number(String(track.id).replace(/^cat:/, ''))
              const row = cd && Number.isFinite(numId) ? cd.prepare('SELECT cover_url, preview_url FROM tracks WHERE id = ?').get(numId) : null
              if (row) {
                if (row.cover_url) track.cover = row.cover_url
                if (!track.preview && row.preview_url) track.preview = row.preview_url
              }
            } catch { /* без обложки тоже работает */ }
          }
          const pl = addCatalogTrack(plId, track, undefined, body.name || '')
          return pl ? json(res, 200, { ok: true, count: (pl.tracks || []).length }) : json(res, 404, { error: 'нет такого плейлиста' })
        } catch (e) { return json(res, 400, { error: String(e.message || e).slice(0, 120) }) }
      })
      return
    }
    const pl = getCatalogPlaylist(plId)
    return pl ? json(res, 200, { playlist: pl }) : json(res, 404, { error: 'нет такого плейлиста' })
  }

  if (url.pathname === '/api/discord' && req.method === 'POST') {
    const data = await readJsonBody(req, 8192).catch(() => null)
    if (!data || (data.clear !== true && !(typeof data.clientId === 'string' && /^\d{17,20}$/.test(data.clientId) &&
      typeof data.title === 'string' && typeof data.artist === 'string' && typeof data.cover === 'string' &&
      Number.isFinite(data.position) && Number.isFinite(data.duration)))) return json(res, 400, {})
    updateDiscord(data.clear === true ? null : data)
    return json(res, 200, {})
  }
  if (url.pathname === '/api/playback-trace' && req.method === 'POST') {
    const body = await readJsonBody(req, 256).catch(() => null)
    if (!validTrace(body?.trace) || !['playing', 'progress', 'error', 'slow-skip'].includes(body.stage)) return json(res, 400, {})
    deliveryEvent(body.stage, {}, body)
    return json(res, 200, {})
  }

  const unplayableWave = (globalThis.__unplayableWave ||= createUnplayableStore({ file: path.join(DATA_DIR, 'unplayable-wave.json') }))
  if (url.pathname === '/api/wave/unplayable' && req.method === 'POST') {
    const body = await readJsonBody(req, 2048).catch(() => null)
    if (!unplayableWave.add(body?.artist, body?.title)) return json(res, 400, { ok: false })
    return json(res, 200, { ok: true })
  }
  if (url.pathname === '/health') {
    // Состояние трёх сервисов пишет приложение (lib.rs, service_state): без него
    // «Navidrome не поднялся» видно только в логе, а человек видит пустую библиотеку.
    let services = {}
    try {
      const file = path.join(DATA_DIR, 'services.json')
      const st = fs.statSync(file)
      const stamp = `${st.mtimeMs}:${st.size}`
      const c = (globalThis.__servicesRead ||= { stamp: '', value: {} })
      if (c.stamp === stamp) services = c.value
      else {
        services = JSON.parse(fs.readFileSync(file, 'utf8'))
        c.stamp = stamp
        c.value = services && typeof services === 'object' ? services : {}
      }
    } catch { /* приложение ещё не писало */ }
    return json(res, 200, {
      ok: !schemaBlock,
      schemaVersion: schemaVersionNow,
      schemaSupported: SCHEMA_VERSION,
      error: schemaBlock,
      services,
    })
  }

  // --- установка быстрого режима (torch) ---
  // Скачивание 2.7 ГБ идёт минутами, поэтому запуск фоновый: POST отвечает сразу,
  // прогресс человек видит через GET /hardware/install.
  if (url.pathname === '/hardware/install' && req.method === 'POST') {
    const INST = (globalThis.__hwInstall ||= { running: false, backend: '', startedAt: 0, lines: [], done: false, error: '', needsRestart: false })
    if (INST.running) return json(res, 200, { ok: true, already: true, ...publicInstall() })
    let body = {}
    try { body = await readJsonBody(req) || {} } catch { return json(res, 400, { ok: false, error: 'битый JSON' }) }
    const backend = String(body.backend || 'torch')
    if (backend !== 'torch') return json(res, 400, { ok: false, error: 'ставится только torch' })
    // Проверяем, что ставить есть куда: карта должна подходить, а место — быть.
    const opt = optionsFor(detectHardware()).find((o) => o.id === backend)
    if (!opt || !opt.available) return json(res, 400, { ok: false, error: (opt && opt.reason) || 'недоступно' })
    if (opt.installed) return json(res, 200, { ok: true, already: true, installed: true })
    // torch уже стоит, а весов MuQ нет: качать 2.7 ГБ заново незачем.
    if (opt.torchInstalled && !opt.weights) {
      const INST0 = (globalThis.__hwInstall ||= { lines: [] })
      Object.assign(INST0, {
        running: true, backend, startedAt: Date.now(), lines: [], done: false,
        error: '', needsRestart: false, verified: false, dir: gpuDir(),
      })
      beginWeights(INST0)
      return json(res, 202, { ok: true, started: true, backend, weightsOnly: true })
    }
    // Python рабочего venv — только чтобы запустить pip. Ставим НЕ в него:
    // torch идёт в отдельную папку embedder/.venv-gpu, рабочий venv не меняется
    // вообще. Оборванная загрузка на 2.7 ГБ оставит приложение с эмбеддером.
    const py = pipHost({ root: ROOT })
    if (!py) return json(res, 503, { ok: false, error: 'не найден python для установки' })
    // У установленного приложения pip нет вовсе: embeddable-питон из поставки
    // (bin/python) отвечает «No module named pip». Кладём wheel pip в его
    // Lib/site-packages — один раз, дальше hasPip() выходит сразу.
    try {
      await ensurePip({ python: py, log: (m) => INST.lines.push(String(m).slice(0, 200)) })
    } catch (e) {
      return json(res, 503, { ok: false, error: 'pip: ' + String((e && e.message) || e).slice(0, 160) })
    }
    const target = gpuDir()
    // Ставим во временную папку и переименовываем только после проверки:
    // недокачанный torch не должен выглядеть как установленный.
    const staging = target + '.tmp'
    INST.running = true
    INST.backend = backend
    INST.startedAt = Date.now()
    INST.lines = []
    INST.done = false
    INST.error = ''
    INST.needsRestart = false
    INST.verified = false
    INST.dir = staging
    INST.expectedMb = OPTIONS.torch.installedMb
    // Кэш /hardware помнит «torch не установлен» — после установки он обязан
    // пересчитаться, иначе человек 10 минут видит старое состояние.
    globalThis.__hwCache = null
    try { fs.rmSync(staging, { recursive: true, force: true }) } catch { /* мусор от прошлой попытки */ }
    // Ставим весь набор быстрого режима, а не только torch: muq (модель MuQ)
    // в базовый venv больше не входит — он и приносил 5 ГБ torch всем подряд.
    // torch/torchaudio берём с CUDA-индекса, остальное — с pypi, отсюда два индекса.
    const reqFile = path.join(ROOT, 'embedder', 'requirements-torch.txt')
    const args = fs.existsSync(reqFile)
      ? ['-m', 'pip', 'install', '--no-input', '--target', staging, '-r', reqFile,
        '--extra-index-url', 'https://download.pytorch.org/whl/cu128']
      : ['-m', 'pip', 'install', '--no-input', '--target', staging, 'torch', 'torchaudio',
        '--index-url', 'https://download.pytorch.org/whl/cu128']
    const child = spawn(py, args, { cwd: ROOT, windowsHide: true })
    // Срок на весь pip. Без него зависший процесс (заблокированный индекс,
    // ожидание ввода, мёртвая сеть) оставлял INST.running=true навсегда, и
    // повторная установка блокировалась 409 до перезапуска приложения.
    const PIP_TIMEOUT_MS = 30 * 60 * 1000
    const pipTimer = setTimeout(() => {
      try { child.kill('SIGKILL') } catch { /* уже завершился */ }
      // Запоминаем причину ДО close: убитый ребёнок пришлёт close с code=null,
      // и обработчик ниже иначе затрёт её сообщением «код null».
      globalThis.__pipTimedOut = true
      INST.error = 'pip не уложился в 30 минут — установка прервана'
      INST.running = false
      INST.done = true
      globalThis.__hwCache = null
    }, PIP_TIMEOUT_MS)
    pipTimer.unref?.()
    const push = (chunk) => {
      for (const raw of String(chunk).split(/\r?\n/)) {
        const line = raw.trim()
        if (!line) continue
        INST.lines.push(line.slice(0, 200))
        if (INST.lines.length > 40) INST.lines.shift()
      }
    }
    child.stdout.on('data', push)
    child.stderr.on('data', push)
    const fail = (msg) => {
      clearTimeout(pipTimer)
      INST.error = String(msg).slice(0, 300)
      INST.running = false
      INST.done = true
      globalThis.__hwCache = null
      try { fs.rmSync(staging, { recursive: true, force: true }) } catch { /* не смогли — не страшно */ }
    }
    child.on('error', (e) => fail(String((e && e.message) || e)))
    child.on('close', async (code) => {
      clearTimeout(pipTimer)
      // Убитый по сроку процесс приходит с code=null: не выдаём это за причину,
      // она уже записана таймером, и staging не сносим — там недокачанный torch,
      // его всё равно удалит следующая попытка.
      if (globalThis.__pipTimedOut) {
        globalThis.__pipTimedOut = false
        INST.running = false
        INST.done = true
        return
      }
      if (code !== 0) return fail('pip завершился с кодом ' + code)
      // Проверяем тем же Python и тем же способом, каким его увидит эмбеддер:
      // папка в конце sys.path. Импорт не прошёл — установки не было.
      //
      // Асинхронно, а не execFileSync: torch грузится десятки секунд, и
      // синхронный вызов блокировал event loop — хаб не отвечал ни на один
      // запрос всё это время.
      let ok = false
      let detail = ''
      try {
        const probe = 'import sys; sys.path.append(r"' + staging + '")' +
          '; import torch; print(torch.__version__, torch.cuda.is_available())'
        const out = await new Promise((resolve, reject) => {
          execFile(py, ['-c', probe], { timeout: 180000, windowsHide: true, encoding: 'utf8' },
            (err, stdout) => (err ? reject(err) : resolve(stdout)))
        })
        detail = checkCuda(out)
        ok = true
      } catch (e) {
        detail = String((e && e.message) || e)
      }
      if (!ok) return fail('Проверка PyTorch не пройдена: ' + detail)
      try {
        fs.rmSync(target, { recursive: true, force: true })
        fs.renameSync(staging, target)
      } catch (e) {
        return fail('не удалось переключить папку: ' + String((e && e.message) || e))
      }
      INST.lines.push('проверка: torch ' + detail)
      INST.dir = target
      INST.verified = true
      // torch на месте, но torch-путь берёт веса MuQ из кэша HF, а их в
      // поставке нет. Без них pick_backend остаётся на ONNX — то есть на CPU.
      beginWeights(INST)
    })
    return json(res, 202, { ok: true, started: true, backend, downloadMb: opt.downloadMb })
  }

// --- засев каталога на первом запуске ---
// Друг получал 150 треков за сутки (/grow: GROW_CAP=150 раз в 24 часа) и до 2000
// доходил за 13 дней. Волне на 150 треках не из чего строить цепочки, поэтому
// на первом запуске засеиваем жанровый каталог из seeds.txt и считаем векторы.
if (url.pathname === '/seed' && req.method === 'POST') {
  const db = getCatalog()
  if (!db) return json(res, 503, { ok: false, error: 'каталог недоступен' })
  const st = publicSeed()
  if (st.running) return json(res, 200, { ok: true, already: true, ...st })
  const queries = readSeedQueries({ limit: 500 })
  if (!queries.length) return json(res, 400, { ok: false, error: 'нет seeds.txt' })
  json(res, 202, { ok: true, started: true, queries: queries.length })
  // В фоне: 40 запросов к iTunes и тысячи векторов идут минутами.
  runFirstRunSeed({
    db,
    queries,
    // Первый проход режется по времени на этом железе, а не по константе:
    // на четырёх потоках 200 треков — это 40 минут ожидания.
    firstPass: Math.max(SEED_USABLE, Number(hardwareReport().recommendation?.firstPassTracks) || SEED_FIRST),
    sections: readSeedSections({}),
    preferred: seedPreferredGenres(),
    seed: (d, o) => searchSeeds(d, o),
    // Снимаем паузу: засев — фоновая работа, и ждать, пока человек перестанет
    // слушать, нельзя (на паузе он висел бы бесконечно).
    embed: async (d, o) => {
      try { await fetch(EMBED_URL + '/resume', { method: 'POST', signal: AbortSignal.timeout(4000) }) } catch { /* эмбеддер не поднят */ }
      return embedMissing(d, { ...o, serviceUrl: EMBED_URL })
    },
    log: (m) => console.log('[seed]', m),
  }).catch((e) => console.error('[seed]', e && e.message))
  return
}
if (url.pathname === '/seed') {
  const db = getCatalog()
  // needed решает фронт: на полном каталоге засев не нужен, и мастер не должен
  // дёргать /seed сам — иначе другу зальёт лишнее поверх готового каталога.
  return json(res, 200, { ...publicSeed(), needed: Boolean(db && needsSeed(countTracks(db))) })
}

  // Tauri forwards bodies via POST. Keep DELETE for older clients.
  if ((url.pathname === '/hardware/remove' && req.method === 'POST') ||
      (url.pathname === '/hardware/install' && req.method === 'DELETE')) {
    if (req.headers.origin) return json(res, 403, { ok:false, error:'Удаление доступно из приложения' })
    const body = req.method === 'POST' ? await readJsonBody(req) : {}
    if (req.method === 'POST' && typeof body?.weights !== 'boolean') return json(res, 400, { ok:false, error:'Не указан выбор моделей' })
    const INST = (globalThis.__hwInstall ||= {})
    if (INST.running) return json(res, 409, { ok:false, error:'Дождитесь завершения установки' })
    globalThis.__hwCache = null
    try {
      const {gpuMb,weightsMb} = gpuCleanup(ROOT,{remove:true,weights:body.weights === true})
      Object.assign(INST, { done:false, verified:false, needsRestart:true, dir:'', error:'', downloadedMb:0, lines:[] })
      return json(res, 200, { ok:true, removed:true, removedMb:gpuMb+weightsMb, needsRestart:true })
    } catch (e) { return json(res, 500, { ok:false, error:'Не удалось удалить: '+String(e.message).slice(0,160) }) }
  }

  // --- комплект: ffmpeg, Python, yt-dlp ---
// Ничего не качается, пока в системе есть пригодное: своя копия нужна только
// когда брать нечего. Ставим в LOCALAPPDATA, чтобы обновление приложения
// не перезаписывало папку (и не падало на заблокированном python.exe).
if (url.pathname === '/runtime' && req.method === 'POST') {
  const S = runtimeState()
  if (S.running) return json(res, 200, { ok: true, already: true, ...publicRuntime() })
  const plan = downloadPlan().plan
  if (!plan.length) return json(res, 200, { ok: true, nothing: true, ...publicRuntime() })
  Object.assign(S, { running: true, done: false, error: '', startedAt: Date.now(), log: ['качаю: ' + plan.join(', ')] })
  json(res, 202, { ok: true, started: true, plan })
  ;(async () => {
    try {
      await ensureRuntime({ log: (m) => { S.log.push(String(m).slice(0, 200)); if (S.log.length > 20) S.log.shift() } })
      S.done = true
      // Пути могли появиться — кэш конфига и /hardware обязан их увидеть.
      globalThis.__cfgCache = null
      invalidateConfig?.()
    } catch (e) {
      S.error = String((e && e.message) || e).slice(0, 300)
    } finally {
      S.running = false
    }
  })()
  return
}
if (url.pathname === '/runtime') return json(res, 200, publicRuntime())

if (url.pathname === '/hardware/install') return json(res, 200, publicInstall())

  // Железо и рекомендация по нагрузке: мастер первого запуска спрашивает один раз.
  // nvidia-smi — подпроцесс, поэтому ответ кэшируется; железо за сессию не меняется.
  if (url.pathname === '/hardware') {
    if (!globalThis.__hwCache || Date.now() - globalThis.__hwCache.at > 10 * 60 * 1000) {
      let cleanup = null
      try { cleanup = gpuCleanup(ROOT) } catch { /* fail closed for redirected or inaccessible directories */ }
      globalThis.__hwCache = { at: Date.now(), body: { ...hardwareReport(), cleanup, weights: hasWeights({ root: ROOT }) } }
    }
    return json(res, 200, globalThis.__hwCache.body)
  }

  if (url.pathname === '/features') {
    return json(res, 200, readFeatures())
  }

  if (url.pathname === '/index') {
    if (indexing) return json(res, 200, { started: false, running: true })
    indexing = indexAll(() => {})
      .then((r) => { indexing = null; return r })
      .catch(() => { indexing = null })
    return json(res, 200, { started: true })
  }


if (url.pathname === '/ym-login' && req.method === 'POST') {
  if (ymToken() && ymAuthState().state !== 'expired') return json(res, 200, { ok: true, already: true })
  try { return json(res, 200, await ymDevice.start()) }
  catch { return json(res, 500, { error: 'Не удалось получить код Яндекса' }) }
}


// node:https и undici до avatars.yandex.net тормозят (8-12 с), curl — 0.2 с. Тянем через curl.
function curlImage(target) {
  return new Promise((resolve) => {
    execFile('curl', ['-s', '--max-time', '20', '-A', 'MangoMusic/0.1', target],
      { encoding: 'buffer', maxBuffer: 4 * 1024 * 1024 },
      (err, stdout) => {
        if (err) return resolve(null)
        const buf = Buffer.from(stdout)
        if (buf.length < 64) return resolve(null)
        const type = sniffImage(buf)
        if (!type) return resolve(null)
        if (buf.length > IMG_MAX) return resolve(null)
        resolve({ type, buf })
      })
  })
}

async function warmImage(target) {
  if (!target) return null
  const cached = imgCache.get(target)
  if (cached) return cached
  try {
    const got = await curlImage(target)
    if (!got) return null // ошибку/мусор не кэшируем: следующий запрос повторит
    if (imgCache.size > 500) imgCache.delete(imgCache.keys().next().value)
    imgCache.set(target, got)
    return got
  } catch { return null }
}

if (url.pathname === '/img') {
  const target = url.searchParams.get('u') || ''
  if (!/^https?:\/\//.test(target)) return json(res, 400, { error: 'bad url' })
  const hit = imgCache.get(target)
  if (hit) { res.writeHead(200, { 'Content-Type': hit.type, 'Cache-Control': 'public, max-age=86400' }); return res.end(hit.buf) }
  const got = await warmImage(target)
  if (!got) return json(res, 502, { error: 'upstream' })
  res.writeHead(200, { 'Content-Type': got.type, 'Cache-Control': 'public, max-age=86400' })
  return res.end(got.buf)
}

if (url.pathname === '/audio') {
  // noMark: внутренние запросы (добор каталога, эмбеддинг iTunes-превью) не должны
  // выглядеть как воспроизведение — иначе syncEmbedderPause ставит эмбеддер на паузу,
  // и тот же добор получает 503 от самого себя.
  if (!url.searchParams.get('noMark')) markPlayback()
  // прокси внешнего аудио с CORS: без него Web Audio (эквалайзер) отдаёт тишину на кросс-доменный поток
  const target = url.searchParams.get('u') || ''
  if (!/^https?:\/\//.test(target)) return json(res, 400, { error: 'bad url' })
  return proxyAudio(target)
}

async function proxyAudio(target, fallback = false) {
  try {
    const upHeaders = {}
    if (req.headers.range) upHeaders.Range = req.headers.range
    if (String(target).includes('googlevideo.com')) {
      for (const v of ytUrlCache.values()) {
        if (v.url !== target || !v.headers) continue
        for (const [k, val] of Object.entries(v.headers)) if (/^(user-agent|referer|origin)$/i.test(k)) upHeaders[k] = String(val)
        break
      }
    }
    // Это поток на всю длину трека, а не короткий запрос: 20 с обрывали всё,
    // что длиннее превью. Обрыв клиента гасим через res.on('close').
    const ctrl = new AbortController()
    const kill = setTimeout(() => ctrl.abort(), 30 * 60 * 1000)
    res.on('close', () => { clearTimeout(kill); try { ctrl.abort() } catch { /* уже закрыт */ } })
    const startup = setTimeout(() => ctrl.abort(), 20000)
    let up, first, reader, upType
    try {
      up = await fetch(target, { headers: upHeaders, signal: ctrl.signal })
      upType = (up.headers.get('content-type') || '').toLowerCase()
      if (![200, 206].includes(up.status) || !up.body || /^(text\/|application\/(json|xml|problem\+json))/.test(upType)) {
        ctrl.abort()
        if (fallback) return false
        return json(res, 502, { error: 'Источник не вернул аудио' })
      }
      reader = up.body.getReader()
      first = await reader.read()
      if (first.done || !first.value?.length) return fallback ? false : json(res, 502, { error: 'Пустой аудиопоток' })
    } finally { clearTimeout(startup) }
    // audio/x-m4p (защищённый AAC от Apple) Chromium не играет: отдаём как audio/mp4.
    const mime = upType.includes('m4p') || upType.includes('m4a') ? 'audio/mp4' : upType || 'audio/mpeg';
    const h = {
      'Content-Type': mime,
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Expose-Headers': 'Content-Range, Content-Length, Accept-Ranges',
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'no-store',
    }
    const cr = up.headers.get('content-range')
    if (cr) h['Content-Range'] = cr
    const cl = up.headers.get('content-length')
    if (cl) h['Content-Length'] = cl
    res.writeHead(up.status === 206 ? 206 : 200, h)
    try {
      for (let part = first; ; part = await reader.read()) {
        const { done, value } = part
        if (done) break
        if (res.destroyed) break
        if (!res.write(Buffer.from(value))) await new Promise(resolve => {
          const resume = () => { res.off('drain', resume); res.off('close', resume); resolve() }
          res.once('drain', resume); res.once('close', resume)
        })
      }
      res.end()
    } catch { try { res.destroy() } catch { /* ignore */ } }
    return
  } catch (e) {
    if (fallback && !res.headersSent) return false
    if (!res.destroyed && !res.headersSent) return json(res, 502, { error: 'Аудиопоток недоступен' })
    if (!res.destroyed) res.destroy()
    return
  }
}
if (url.pathname === '/onboarding/collections' && req.method === 'POST') {
  if (!originAllowed(req, url)) return json(res, 403, { error: 'forbidden' })
  try {
    const lists = await ymTasteLists()
    // Полный скан плейлистов коллекции: треки попадают в профиль вкуса сразу,
    // не дожидаясь, пока человек вручную перенесёт каждый плейлист.
    let timer
    await Promise.race([
      refreshYmPool().catch(() => null),
      new Promise((resolve) => { timer = setTimeout(resolve, 6000); timer.unref?.() }),
    ]).finally(() => clearTimeout(timer))
    return json(res, 200, { lists, playlistSync: globalThis.__ymPlaylistSync || null })
  }
  catch (e) {
    console.error('onboarding collections:', String((e && e.stack) || e).slice(0, 500))
    return json(res, 200, { error: 'Коллекция недоступна' })
  }
}

if (url.pathname === '/ym-status') {
  // state: none | ok | expired | unknown — фронт показывает это точкой в сайдбаре.
  const auth = ymAuthState()
  return json(res, 200, { authed: !!ymToken(), state: auth.state, reason: auth.reason, ...ymDevice.status() })
}

if (url.pathname === '/ym-stop' && req.method === 'POST') {
  if (['running', 'paused'].includes(getTransfer().status().status)) getTransfer().control('cancel')
  return json(res, 200, { ok: true })
}

if (url.pathname === '/ym-import-status' && req.method === 'GET') return json(res, 200, getTransfer().status())
if (url.pathname === '/playlist-download' && req.method === 'POST') {
  try {
    const body = await readJsonBody(req, 1024 * 1024)
    pruneJobs()
    return json(res, 200, getTransfer().startPlaylist(body, 'pljob' + Date.now() + '-' + ++seq))
  } catch (e) {
    return json(res, 200, { error: e.message || 'Не удалось скачать плейлист' })
  }
}
if (url.pathname.startsWith('/youtube-import/')) {
  try {
    if (req.method === 'GET' && url.pathname === '/youtube-import/status') return json(res, 200, youtubeImport.status(url.searchParams.get('id')))
    if (req.method === 'POST') {
      const body = await readJsonBody(req, 131072)
      if (url.pathname === '/youtube-import/preview') return json(res, 200, youtubeImport.start(body))
      if (url.pathname === '/youtube-import/cancel') return json(res, 200, youtubeImport.cancel(body.id))
    }
    return json(res, 404, {error:'Неизвестная операция'})
  } catch (e) { return json(res, 200, {error:e.message}) }
}
if (['/ym-import', '/ym-import-preview', '/ym-import-control'].includes(url.pathname) && req.method === 'POST') {
  try {
    const body = await readJsonBody(req, url.pathname === '/ym-import' ? 8 * 1024 * 1024 : 65536)
    if (url.pathname === '/ym-import-control') {
      if (body.playlistId && getTransfer().status().playlistId !== body.playlistId) throw new Error('Очередь загрузки изменилась')
      return json(res, 200, getTransfer().control(body.action))
    }
    if (body.kind !== undefined && !['playlist', 'song'].includes(body.kind)) throw new Error('Неизвестный тип ссылки')
    const playlist = await ymPlaylistTracks(body.url, body.kind)
    if (url.pathname === '/ym-import-preview') {
      const db = body.taste && getCatalog()
      return json(res, 200, db ? { ...playlist, matched: matchTasteTracks(matrixFor(db).meta, playlist.tracks) } : playlist)
    }
    const pl = selectTracks(playlist, body)
    pruneJobs()
    const id = 'ymjob' + Date.now() + '-' + ++seq
    getTransfer().start(pl, id, body.playlistId)
    return json(res, 200, { jobId: id, title: pl.title, count: pl.count })
  } catch (e) {
    return json(res, 200, { error: e.message || 'Не удалось импортировать плейлист' })
  }
}

if (url.pathname === '/search') {
  // markPlayback здесь стоял по ошибке: поиск — не воспроизведение. Каждый
  // запрос продлевал окно «идёт звук» на минуту, и фоновый эмбеддинг (в том
  // числе засев каталога на первом запуске) не работал у активного человека.
  const q = (url.searchParams.get('q') || '').trim()
    if (!q) return json(res, 200, { results: [] })
    // Кэш ключуется и флагом noAi: иначе отфильтрованная выдача одного режима
    // отдавалась другому, и тумблер «скрывать ИИ» переставал работать после
    // первого же закэшированного запроса.
    const noAi = wantsNoAi(url)
    const cacheKey = 'cat:' + q + (noAi ? '|noai' : '')
    const hit = cacheGet(cacheKey)
    if (hit) return json(res, 200, { results: hit, cached: true })
    const partial = url.searchParams.get('refresh') === '1' ? null : cacheGetPrefix('cat:', q, noAi)
    if (partial) return json(res, 200, { results: partial, cached: true, partial: true })
    try {
      const items = filterAiMarked(applyTrackCovers(await catalogSearch(q)), noAi)
      cacheSet(cacheKey, items)
      return json(res, 200, { results: items, total: items.length })
    } catch (e) {
      return json(res, 500, { error: e.message })
    }
  }


// Тело обработчика выполняется заново на каждый запрос: кэш живёт только на globalThis.
const ytUrlCache = (globalThis.__ytUrlCache ||= new Map())

// Векторы треков, которых нет в каталоге (онлайн-результаты поиска): считаем один раз и помним.
const SEED_VEC_FILE = path.join(DATA_DIR, 'seed-vectors.json')
const seedVecs = (globalThis.__seedVectors ||= (() => {
  try { return JSON.parse(fs.readFileSync(SEED_VEC_FILE, 'utf8')) } catch { return {} }
})())
function currentPlaylistTaste(db) {
  if (!db) return null
  try {
    const stamp = [playlistStorePath(), LIB_VECTORS_FILE, SEED_VEC_FILE].map(file => {
      const stat = fs.statSync(file, {throwIfNoEntry:false})
      return stat ? `${stat.mtimeMs}:${stat.size}:${stat.ino}` : '-'
    }).join('|')
    return readPlaylistTaste(matrixFor(db), loadLibVectors(), seedVecs, stamp, listCatalogPlaylists, globalThis.__ndCache?.songs, artistGraph())
  } catch (err) {
    console.error('playlist taste:', err.message)
    return null
  }
}
function rememberSeedVec(key, vec, model, source, artist = '', title = '') {
  seedVecs[key] = { vec, model, source, at: Date.now(), artist, title }
  // seedVecs мутируется in-place: индекс и кэши профилей должны увидеть запись.
  globalThis.__seedVecsVersion = (globalThis.__seedVecsVersion || 0) + 1
  // Таймер общий на процесс: локальная переменная жила один запрос, поэтому
  // антидубль не срабатывал и каждый запрос планировал свою запись файла.
  if (!globalThis.__seedFlush) {
    globalThis.__seedFlush = setTimeout(() => {
      globalThis.__seedFlush = null
      try { fs.writeFileSync(SEED_VEC_FILE, JSON.stringify(seedVecs)) } catch { /* не критично */ }
    }, 2000)
  }
}
const perf = (globalThis.__perf ||= makeTimings(300))
function timeIt(name, fn) {
  const t0 = Date.now()
  try { return fn() } finally { perf.record(name, Date.now() - t0) }
}

// Воспроизведение = «не жарь на старте»: эмбеддер уступает только пик старта
// трека (резолв yt-dlp + закачка), а не всю песню. Замер 2026-12-12: окно в
// 60 с глушило засев каталога на всё время прослушивания — человек слушает,
// векторы стоят. Воспроизведение GPU не использует вовсе, поэтому векторы на
// карте звуку не мешают; решение и обоснование — tools/playback-pause.mjs.
function markPlayback() { globalThis.__playbackAt = Date.now() }

// Пользовательский эмбедд (волна по треку) и фоновый таймер паузы делят один
// эмбеддер. Раньше /wave успевал отправить /resume, а тик syncEmbedderPause
// тут же слал /pause — /embed получал 503, и волна молча падала в личный
// профиль (фонк вместо русского трека). Сериализуем управление паузой: пока
// идёт пользовательский эмбедд, таймер не трогает эмбеддер.
function withEmbedderLock(fn) {
  const prev = globalThis.__embedderLock || Promise.resolve()
  const run = prev.then(fn, fn)
  globalThis.__embedderLock = run.then(() => {}, () => {})
  return run
}

// На globalThis, а не в области handle: тело handle выполняется заново на
// каждый запрос, и локальная копия всегда false — /perf показывал «эмбеддер
// работает», пока таймер держал его на паузе (тот же класс, что кнопка
// «Стоп» и кэш Navidrome в чате №30).
async function syncEmbedderPause() {
  if (globalThis.__embedSyncBusy) return
  globalThis.__embedSyncBusy = true
  try {
    await withEmbedderLock(async () => {
      if ((globalThis.__embedInFlight || 0) > 0) return
      const shouldPause = embedderShouldPause(Date.now(), globalThis.__playbackAt)
      if (shouldPause === globalThis.__embedderPaused) return
      try {
        const result = await fetch(EMBED_URL + (shouldPause ? '/pause' : '/resume'), { method: 'POST', signal: AbortSignal.timeout(4000) })
        if (result.ok) globalThis.__embedderPaused = shouldPause
      } catch { /* эмбеддер не запущен — не наша печаль */ }
    })
  } finally {
    globalThis.__embedSyncBusy = false
  }
}
// Один таймер на процесс, а не один на запрос: тело handle выполняется
// заново на каждый запрос, и раньше после N запросов работали N интервалов,
// каждый дёргал эмбеддер по сети каждые 20 с.
if (!testListen && !globalThis.__embedderPauseTimer) {
  // 3 с, а не 20: окно удержания теперь 5 с, и опрос раз в 20 с его бы
  // просто не увидел — пауза не встала бы никогда. Сам тик дешёвый: пока
  // состояние не меняется, сеть не трогается (guard в syncEmbedderPause).
  globalThis.__embedderPauseTimer = setInterval(syncEmbedderPause, 3000)
  globalThis.__embedderPauseTimer.unref?.()
}
// Синхронно: асинхронный вариант оставлял пустой SSL_CERT_FILE первому запросу,
// и yt-dlp падал на TLS ("Command failed") — воспроизводилось сразу после рестарта хаба.
//
// Но искать заново на КАЖДЫЙ запрос нельзя: это синхронный спавн python,
// который блокирует event loop до 20 с. Путь к certifi между запросами не
// меняется, поэтому успешный результат кэшируется на globalThis. Пустой
// результат НЕ кэшируется: python могли поставить позже, и тогда поиск
// должен повториться.
const sslCert = (globalThis.__sslCert ||= { file: globalThis.__sslCertFile || process.env.SSL_CERT_FILE || '', checkedAt: 0 })
if (!testListen && !sslCert.file && Date.now() - sslCert.checkedAt > 5 * 60 * 1000) {
  sslCert.checkedAt = Date.now()
  try {
    const found = String(execFileSync(pyBin(), ['-c', 'import certifi;print(certifi.where())'], { timeout: 20000, windowsHide: true }) || '').trim()
    if (found) { sslCert.file = found; globalThis.__sslCertFile = found }
  } catch { /* повторим через 5 минут, а не на каждом запросе */ }
}
const sslCertFile = sslCert.file

// Все вызовы yt-dlp идут через одну очередь: два процесса одновременно, и
// воспроизведение обгоняет прогрев. Замер: без очереди пять параллельных yt-dlp
// растягивали извлечение ссылки с 4 до 83 секунд.
const YT_PY_PARALLEL = Number(process.env.YT_PY_PARALLEL || 2)
const YT_PRIO_PLAY = 1
const YT_PRIO_WARM = 5
// ВАЖНО: весь этот блок лежит внутри handle(), то есть выполняется заново на
// каждый запрос. Всё состояние обязано жить на globalThis — иначе очередь и пул
// экстракторов создаются заново, и каждый запрос плодит свои python-процессы
// (в замере доходило до шести живых процессов, и они душили друг друга).
// Два пула, а не один. Замер 2026-12-06: прогрев стартует вместе с волной и
// занимает оба слота общего лимитера. Первый play приходит через 1-2 с и ждёт
// освобождения слота — при восьми прогреваемых треках это давало 10+ с на
// первом треке при мгновенных следующих. У воспроизведения и прогрева разные
// python-процессы, и каждый всё равно обрабатывает по одному запросу, поэтому
// раздельные пулы не увеличивают число процессов — они лишь перестают
// ставить play в очередь за прогревом.
const YT_WARM_PY = Number(process.env.YT_WARM_PY || 1)
const ytPlayLimiter = (globalThis.__ytPlayLimiter ||= createLimiter({ parallel: YT_PY_PARALLEL }))
const ytWarmLimiter = (globalThis.__ytWarmLimiter ||= createLimiter({ parallel: YT_WARM_PY }))
const ytLimiter = {
  run(fn, prio = YT_PRIO_WARM, deadline) {
    const warm = typeof prio === 'object' ? prio : null
    const lane = (warm && ytWarmLimiter.inSlot()) || prio >= YT_PRIO_WARM ? ytWarmLimiter : ytPlayLimiter
    const task = lane.run(fn, Number(prio), deadline)
    if (warm && lane === ytWarmLimiter && task.promote) {
      warm.promotions.add(task)
      const forget = () => warm.promotions.delete(task)
      task.then(forget, forget)
    }
    return task
  },
  yieldTo(prio, stepMs = 150) {
    return ytPlayLimiter.yieldTo(prio, stepMs)
  },
  get stats() {
    return { play: ytPlayLimiter.stats, warm: ytWarmLimiter.stats }
  },
}

// Сколько первых треков волны греть сразу и сколько прогревов одновременно.
// 2 и 1: играет один трек, следующий нужен через минуты, а воспроизведение
// важнее прогрева — оно и так обгоняет его в очереди по приоритету.
// Сколько первых треков волны резолвить заранее. 8 — вся видимая первая
// страница: ссылка стоит ~1.4 с и ноль трафика, а первый клик после этого
// упирается только в рукопожатие с CDN.
const YT_WARM_MAX = Number(process.env.YT_WARM_MAX ?? 3)
// Сколько ждать один прогрев. Замер: холодный трек при VPN — 4-6 с, то есть
// 90 с с большим запасом. Дольше значит «зависло», и слот надо отпускать.
const YT_WARM_TIMEOUT_MS = Number(process.env.YT_WARM_TIMEOUT_MS ?? 90000)
const YT_WARM_PARALLEL = Number(process.env.YT_WARM_PARALLEL ?? 4)
// Состояние прогрева объявляем ЗДЕСЬ: const не поднимается, и обращение из
// warmYtFiles падало с «Cannot access before initialization». Из-за этого
// прогрев не работал вообще, а выглядело как «прогрев не помогает».
const warmLimit = 1
const ytWarmBackoff = new WarmBackoff({ baseMs: Number(process.env.YT_WARM_BACKOFF_MS || 10000) })
// Один читатель на HTTP-ответ. Не держим загрузку при медленном клиенте.
// После смены попытки нельзя склеивать байты двух источников.
function followWarm(warm, res, ranged, probe = false) {
  let attempt = null
  let offset = 0
  let timer, reader
  const stop = () => {
    clearTimeout(timer)
    reader?.destroy()
    res.off('close', stop)
  }
  const pump = () => {
    if (res.destroyed || res.writableEnded) return stop()
    if (!attempt && warm.attempt?.end >= (probe ? 4096 : 1)) attempt = warm.attempt
    if (attempt && attempt !== warm.attempt) {
      stop()
      return res.destroy()
    }
    if (!attempt || attempt.end <= offset) {
      timer = setTimeout(pump, 40)
      return
    }
    const { size, file } = attempt
    const length = probe ? 4096 : size
    const end = Math.min(attempt.end, length)
    if (!res.headersSent) {
      // Проба читает только префикс. После неё ещё можно сменить транспорт;
      // начавшийся полный поток нельзя переключать даже при повторной пробе.
      if (!probe) warm.started = true
      res.writeHead(ranged ? 206 : 200, {
        'Access-Control-Allow-Origin': '*',
        'Content-Type': 'audio/mp4', 'Accept-Ranges': 'bytes', 'Content-Length': length,
        ...(probe ? { 'X-Mango-Complete': '0', 'Access-Control-Expose-Headers': 'Content-Range, X-Mango-Complete', 'Cache-Control': 'no-store' } : {}),
        ...(ranged ? { 'Content-Range': `bytes 0-${length - 1}/${size}` } : {}),
      })
    }
    reader = fs.createReadStream(file, { start: offset, end: end - 1 })
    reader.once('error', err => {
      // Между выбором пути и асинхронным open прогрев мог опубликовать файл.
      if (err.code === 'ENOENT' && file !== attempt.file && !reader.bytesRead) return pump()
      res.destroy()
    })
    reader.once('end', () => {
      if (reader.bytesRead !== end - offset) return res.destroy()
      offset = end
      if (offset === length) res.end()
      else pump()
    })
    reader.pipe(res, { end: false })
  }
  res.once('close', stop)
  pump()
  return stop
}

function pendingYtFile(key, foreground = false) {
  const pending = ytDownloading.get(key) || ytWarming.get(key)
  if (foreground) pending?.warm?.promote()
  return pending
}

function warmFile(key, artist, title, file, quality, videoId = null) {
  const existing = ytDownloading.get(key) || ytWarming.get(key)
  if (existing) return existing
  if (ytWarming.size >= warmLimit) return null
  if (typeof ytWarmBackoff !== 'undefined' && ytWarmBackoff.blocked()) {
    console.log('[warm]', JSON.stringify({ ok: false, skipped: true, reason: 'backoff', backoffMs: ytWarmBackoff.remaining(), failures: ytWarmBackoff.failures }))
    return null
  }
  const warm = { attempt: null, promotions: new Set(), priority: YT_PRIO_WARM, valueOf() { return this.priority } }
  warm.promote = () => {
    warm.priority = YT_PRIO_PLAY
    for (const task of warm.promotions) task.promote(ytPlayLimiter, YT_PRIO_PLAY)
  }
  const job = ytDownload(artist, title, file, quality, warm, null, warm, videoId)
  job.warm = warm
  ytWarming.set(key, job)
  const warmTrackKeyOf = () => (typeof trackKey === 'function' ? trackKey(artist, title) : (String(artist || '').toLowerCase() + '|' + String(title || '').toLowerCase()))
  if (typeof ytWarmBackoff !== 'undefined') job.then(() => {
    ytWarmBackoff.recordSuccess()
    try { globalThis.__ytWarmFails?.delete(warmTrackKeyOf()) } catch { /* счётчик не критичен */ }
  }, (e) => {
    const st = ytWarmBackoff.recordFailure(e)
    console.log('[warm]', JSON.stringify({ ok: false, artist, title, ...st }))
    // Счётчик неудач прогрева: трек, который не греется (битый экстракт,
    // bot-check, мёртвые зеркала), не ставим в раннюю часть очереди, пока
    // есть готовые варианты. Иначе человек упирается в 10-секундную тишину.
    try {
      const warmTrackKey = warmTrackKeyOf()
      const fails = (globalThis.__ytWarmFails ||= new Map())
      fails.set(warmTrackKey, (fails.get(warmTrackKey) || 0) + 1)
      if (fails.size > 600) fails.delete(fails.keys().next().value)
    } catch { /* счётчик не критичен */ }
    // Подтверждённого «нигде нет» хватит надолго: не тянем такой трек в волну
    // снова и не запускаем поиск на каждом обновлении.
    if (isDefinitiveMiss(e) && globalThis.__unplayableWave) {
      globalThis.__unplayableWave.add(artist, title, { dead: true })
    }
  })
  job.catch(() => {}).finally(() => { if (ytWarming.get(key) === job) ytWarming.delete(key) })
  return job
}

// Живой python-процесс с yt_dlp. CLI стоит ~0.9 с на старт интерпретатора и
// заново тянет player JS; один процесс отвечает за 1.3-1.6 с (замер 2026-12-05).
const ytExtractors = (globalThis.__ytExtractors ||= new Map())
/**
 * Экстрактор по приоритету: свой процесс на воспроизведение и свой на прогрев.
 *
 * Почему не один. yt_dlp не потокобезопасен, поэтому внутри процесса запросы
 * идут строго по очереди. С одним процессом прогрев стоял перед воспроизведением:
 * в логе extract доходил до 5 с вместо 1.4 с. Два процесса — и очередь общая
 * только внутри своего класса задач.
 */
function extractorScript() {
  const dirs = [path.dirname(process.execPath), path.join(process.cwd(), 'tools')]
  try { dirs.unshift(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([a-z]:)/i, '$1'))) } catch { /* SEA */ }
  for (const dir of dirs) {
    const script = path.join(dir, 'yt-extract.py')
    if (!fs.existsSync(script)) continue
    const webm = path.join(dir, 'yt-extract-webm.py')
    return fs.existsSync(webm) ? webm : script
  }
}
function extractor(prio = YT_PRIO_PLAY) {
  // При повышении уже начатая стадия сохраняет своего экстрактора.
  const lane = (typeof prio === 'object' && ytWarmLimiter.inSlot()) || prio >= YT_PRIO_WARM ? 'warm' : 'play'
  const hit = ytExtractors.get(lane)
  if (hit) return hit
  // В собранном exe (Node SEA) import.meta.url может быть недоступен, поэтому
  // ищем скрипт в трёх местах: рядом с модулем, рядом с exe, в tools/ от cwd.
  const script = extractorScript()
  if (!script) throw new Error('Нет локального скрипта поиска')
  const ex = createExtractor({
    python: pyBin(),
    script,
    env: { SSL_CERT_FILE: sslCertFile || process.env.SSL_CERT_FILE || '' },
  })
  ytExtractors.set(lane, ex)
  return ex
}


// --- Резолв трека в конкретный ролик (кэш + выбор, без «первого попавшегося») ---
const RESOLVE_FILE = path.join(path.dirname(FEATURES), 'yt-resolve.json')


// Тоже на globalThis: иначе файл кэша читается с диска на каждый запрос, а
// rememberResolve пишет в объект, который умирает вместе с запросом.
const resolveCache = (globalThis.__resolveCache ||= loadResolveCache(RESOLVE_FILE))
// Таймер записи кэша резолва — тоже общий на процесс (см. ниже).
function rememberResolve(artist, title, hit) {
  // v — версия ранжирования. Старые записи без неё не загрузятся: выбор,
  // сделанный сломанным сравнением артиста, иначе живёт в кэше 30 дней.
  deliveryEvent('selected', { duration: hit.duration })
  resolveCache[(artist + '|' + title).toLowerCase()] = { id: hit.id, dur: hit.duration, title: hit.title, channel: hit.channel || hit.uploader, at: Date.now(), v: RESOLVE_VERSION, artistCheck: 1, versionCheck: 2 }
  if (hit.alternatives) Object.defineProperty(resolveCache[(artist + '|' + title).toLowerCase()], 'alternatives', { value: hit.alternatives })
  if (!globalThis.__resolveFlush) {
    globalThis.__resolveFlush = setTimeout(() => {
      globalThis.__resolveFlush = null
      saveResolveCache(RESOLVE_FILE, resolveCache)
    }, 2000)
  }
}

// Мёртвые и геоблокированные ролики: запоминаем, чтобы не пробовать их снова.
const deadVideos = (globalThis.__deadVideos ||= new Set())

// Сколько помним, что трека нет на YouTube. Полчаса: за это время поиск у
// YouTube может починиться, а повторять 78 секунд поиска на каждый клик нельзя.
const MISS_TTL = 30 * 60 * 1000

// Источник поиска. Замер 2026-12-06 (40 треков, две волны): каталог YouTube
// Music попадает 32 раза, поиск по видео 30, а вместе — 39. Промахи разные,
// поэтому сначала каталог (0.6 с против 2.0 с), при промахе — прежний каскад.
// Каталог необязателен: нет пакета в bin/python — флаг падает, всё работает
// по-старому, как до этой правки.
const YT_SEARCH_SOURCE = process.env.YT_SEARCH_SOURCE || 'hybrid'
// Каталог ответил «нет пакета/сеть» — второй раз не пробуем полчаса.
const ytmState = (globalThis.__ytmState ||= { downUntil: 0 })
// Кто нашёл ролик — каталог или поиск по видео. Нужно для лога: без этой
// отметки не видно, работает ли гибрид вообще.
const ytSearchSrc = (globalThis.__ytSearchSrc ||= new Map())

// Кандидаты из каталога YouTube Music. Пустой массив — каталог недоступен:
// воспроизведение не должно зависеть от необязательного пакета.
function ytmCandidates(artist, title, prio) {
  if (YT_SEARCH_SOURCE === 'video') return Promise.resolve([])
  if (Date.now() < ytmState.downUntil) return Promise.resolve([])
  // ytPick уже держит слот: второе ожидание при двух запросах блокирует оба.
  return (async () => {
    const r = await extractor(prio).extract({ mode: 'ytm', artist: artist.normalize('NFC'), title: title.normalize('NFC'), n: 8 })
    if (!r.ok) {
      // Нет пакета или сеть отвалилась: не долбим каталог на каждом треке.
      ytmState.downUntil = Date.now() + MISS_TTL
      console.log('[yt] каталог недоступен, поиск по видео: ' + String(r.error || '').slice(0, 90))
      return []
    }
    // В songs поле channel — исполнители релиза, а не канал перезалившего видео.
    // Отсеиваем чужие релизы до выбора как основного, так и запасных ID.
    const wanted = tokens(artist)
    return (r.candidates || []).filter(c => {
      if (!wanted.length) return true
      const credited = new Set(tokens(c.channel || c.title))
      return wanted.every(word => credited.has(word))
    }).map((c) => ({
      id: c.id,
      duration: c.duration || 0,
      title: c.title || '',
      channel: c.channel || '',
    }))
  })()
}
const NO_MATCH = 'ни один кандидат не подошёл под трек'

// Подтверждённое «трека нет» (а не таймаут/сеть). Только такие ошибки дают
// долгий бан в волне; временный сбой лечится следующим запуском.
function isDefinitiveMiss(e) {
  if (!e) return false
  if (String(e.message || '') === NO_MATCH) return YT_SEARCH_SOURCE === 'video' || Date.now() >= ytmState.downUntil
  if (e.code === 'NOT_MUSIC' || e.code === 'NO_ORIGINAL') return true
  return ['unavailable', 'rights', 'age'].includes(e.unavailableReason)
}

const earlySearchBusy = (globalThis.__earlySearchBusy ||= { busy: false })
const releaseRefs = (globalThis.__releaseRefs ||= new Map())
function releaseRef(artist, title, allowSolo = false) {
  const solo = !/, | & /.test(artist)
  if (solo && !allowSolo) return null
  const key = scReleaseKey(artist, title, 'metadata')
  const hit = releaseRefs.get(key)
  if (hit?.until > Date.now()) return hit.job
  const entry = { until: Date.now() + 60000 }
  const query = firstArtist(artist) + ' ' + title
  const exactRows = rows => rows.filter(row => verifiedReserve(row, { artist, title, duration: row.duration }))
  entry.job = itunesSearch(query, 8).catch(() => []).then(async rows => {
    let exact = exactRows(rows)
    if (solo && !exact.length) exact = exactRows(await deezerSearch(query, 8))
    if (!exact.length || exact.some(r => Math.abs(r.duration - exact[0].duration) > 3)) return null
    entry.until = Date.now() + 6 * 3600000
    return exact[0]
  }).catch(() => null)
  if (releaseRefs.size >= 300) releaseRefs.delete(releaseRefs.keys().next().value)
  releaseRefs.set(key, entry)
  return entry.job
}
function ytPick(artist, title, prio = YT_PRIO_PLAY, deadline = Infinity) {
  // Extended Mix проверяем по длительности релиза, когда точной пометки
  // в ролике нет. Для одиночного артиста справочник тоже нужен.
  // Нейтральный хвост издания («(Original Mix)», «(オリジナル)») снимается при
  // сравнении названий, поэтому без длительности релиза одноимённая чужая
  // запись того же артиста могла выиграть: m.o.v.e «Days(オリジナル)» 5:10
  // против «DAYS» из другого альбома 4:39.
  const reference = releaseRef(artist, title, /\bextended\b/i.test(title) || stripEditionSuffix(title) !== title)
  const matching = async rows => {
    const release = await reference
    return release ? rows.filter(row => Math.abs(row.duration - release.duration) <= 3) : rows
  }
  const rkey = (artist + '|' + title).toLowerCase()
  const cached = resolveCache[rkey]
  // Кэш не отдаёт ролик, уже признанный не музыкой.
  //
  // Без этой проверки фильтр работал бы наполовину: в кэше остаётся
  // отвергнутый id (его записал rememberResolve ДО извлечения), и каждый
  // следующий запрос снова начинал с него, тратил 2-3 с на отказ и только
  // потом брал альтернативу. Замер: 2.9 с вместо 1.4 на трек.
  // Старые сопоставления без проверки артиста пересматриваем при поиске, без сброса файлов.
  if (cached?.artistCheck === 1 && cached.versionCheck === 2 && cached.id && !deadVideos.has(cached.id)) {
    deliveryEvent('resolve-hit')
    return Promise.resolve(cached)
  }
  const manual = playback.getStore()?.retry
  if (cached?.miss && !manual && Date.now() - cached.at < MISS_TTL) {
    deliveryEvent('cached-miss', { reason: cached.reason })
    return Promise.reject(new Error(NO_MATCH))
  }
  let hadCandidates = false
  deliveryEvent('search')
  // Сначала живой процесс: он отдаёт весь список кандидатов за ~1.3 с, тогда как
  // CLI-поиск стоит 2.9 с и запускается на каждый трек заново.
  const checked = new Set()
  const cli = searchOnce(() => searchCliVariants(artist, title, (query, timeout) => new Promise((resolve, reject) => {
      // Оба пути запрашивают ytsearch8. Не повторяем уже проверенную непустую выдачу.
      if (checked.has(query)) return resolve([])
      timeout = Math.min(timeout, deadline - Date.now())
      if (timeout <= 0) return reject(Object.assign(new Error('Истёк срок поиска'), { code: 'YT_QUEUE_EXPIRED' }))
      execFile(pyBin(), ['-m', 'yt_dlp', '--no-warnings', '--skip-download', '--flat-playlist',
        ...(typeof nodeJsRuntimeArgs === 'function' ? nodeJsRuntimeArgs() : []),
        '--print', '%(id)s\t%(duration)s\t%(title)s\t%(channel)s', 'ytsearch8:' + query],
        { timeout, windowsHide: true, env: { ...process.env, SSL_CERT_FILE: sslCertFile, PYTHONIOENCODING: 'utf-8' } },
        (err, stdout) => {
          if (err) return reject(new Error(String(err.message || 'yt-dlp').slice(0, 120)))
          const rows = parseCandidates(stdout)
          hadCandidates ||= rows.length > 0
          resolve(matching(rows.filter(c => !deadVideos.has(c.id))))
        })
    })))
  const viaDaemon = () => ytLimiter.run(async () => {
    // Первый заход — каталог YouTube Music. Он отвечает за ~0.6 с и знает
    // артистов списком, поэтому на «A, B — трек» не спотыкается. Промахи у
    // каталога и у поиска по видео РАЗНЫЕ: вместе 39 треков из 40 против
    // 30-32 поодиночке, поэтому каскад ниже остаётся фолбэком.
    if (YT_SEARCH_SOURCE !== 'video') {
      const catalog = ytmCandidates(artist, title, prio).then(rows => {
        const usable = rows.filter(c => !deadVideos.has(c.id))
        return usable.length ? usable : null
      })
      const found = Number(prio) === YT_PRIO_PLAY && !earlySearchBusy.busy
        ? await catalogOrBackup(catalog, async () => {
            if (earlySearchBusy.busy) return null
            earlySearchBusy.busy = true
            try { return await cli() } finally { earlySearchBusy.busy = false }
          })
        : await catalog
      if (found && !Array.isArray(found)) {
        rememberResolve(artist, title, found)
        if (resolveCache[rkey]) resolveCache[rkey].alt = found.alt
        deliveryEvent('search-backup')
        return found
      }
      const rows = await matching(found || [])
      hadCandidates ||= rows.length > 0
      const release = rows.length ? await reference : null
      const best = rows.length ? pickBest(rows, artist, title, release?.duration) : null
      if (best) {
        if (ytSearchSrc.size > 500) ytSearchSrc.clear()
        ytSearchSrc.set((artist + '|' + title).toLowerCase(), 'каталог')
        const rest = alternateIds(rows, best, artist, title)
        best.alternatives = rows.filter(row => rest.includes(row.id))
        rememberResolve(artist, title, best)
        const key = (artist + '|' + title).toLowerCase()
        if (resolveCache[key]) resolveCache[key].alt = rest
        return { ...best, alt: rest }
      }
    }
    // Каскад запросов: «A, B — трек» целиком ytsearch не находит. Замер
    // 2026-12-06: 9 треков из 40 (22%) не находились вообще, при этом по
    // отдельности название находилось всегда. Порядок: как есть, первый
    // артист, только название — от точного к широкому.
    // Условие выхода — не «есть кандидаты», а «есть ПОДХОДЯЩИЙ кандидат»:
    // иначе мусорная выдача по точной строке обрывала каскад, и мы играли
    // случайный ролик, хотя по названию без артиста нашлось бы нужное.
    let lastErr = ''
    let tries = 0
    let won = ''
    let best = null
    let usable = []
    for (const q of ytQueryVariants(artist, title)) {
      tries += 1
      const r = await extractor(prio).extract({ mode: 'search', q, n: 8 })
      if (!r.ok) { lastErr = String(r.error || 'ошибка поиска'); continue }
      const rows = (r.candidates || []).map((c) => ({
        id: c.id,
        duration: c.duration || 0,
        title: c.title || '',
        channel: c.channel || '',
      }))
      usable = await matching(rows.filter((c) => !deadVideos.has(c.id)))
      if (rows.length && await reference) checked.add(q)
      hadCandidates ||= rows.length > 0
      usable = artistCandidates(usable, q, artist, title)
      const release = usable.length ? await reference : null
      best = pickBest(usable, artist, title, release?.duration)
      if (best) { won = q; break }
    }
    // Каждый пустой поиск стоит ~0.9-1.9 с тишины. Если вариантов понадобилось
    // больше одного, это надо видеть: иначе «10 секунд на первый трек» опять
    // придётся разгадывать. Победивший запрос пишем тоже.
    if (tries > 1) console.log('[yt] поиск: ' + tries + ' вариантов, победил «' + (won || 'никто') + '»')
    if (best) {
      if (ytSearchSrc.size > 500) ytSearchSrc.clear()
      ytSearchSrc.set((artist + '|' + title).toLowerCase(), 'видео')
    }
    // Ни один вариант не дал подходящего ролика — трек пропускаем. Раньше здесь
    // брался usable[0], и на «Для сна» вместо музыки играл обзор проектора.
    if (!best) throw new Error(lastErr || NO_MATCH)
    const rest = alternateIds(usable, best, artist, title)
    best.alternatives = usable.filter(row => rest.includes(row.id))
    rememberResolve(artist, title, best)
    const key = (artist + '|' + title).toLowerCase()
    if (resolveCache[key]) resolveCache[key].alt = rest
    return { ...best, alt: rest }
  }, prio, deadline)
  return viaDaemon().catch((cause) => ytLimiter.run(async () => {
    const hit = await cli()
    if (hit) {
      rememberResolve(artist, title, hit)
      if (resolveCache[rkey]) resolveCache[rkey].alt = hit.alt
      return hit
    }
    // Только оба чистых промаха: таймаут или сброс не закрывают трек на 30 минут.
    if (checked.size || cause?.message !== NO_MATCH || (YT_SEARCH_SOURCE !== 'video' && Date.now() < ytmState.downUntil)) throw cause
    const reason = hadCandidates ? 'rejected' : 'empty'
    deliveryEvent('miss', { reason })
    resolveCache[rkey] = { miss: true, reason, at: Date.now() }
    if (!globalThis.__resolveFlush) {
      globalThis.__resolveFlush = setTimeout(() => {
        globalThis.__resolveFlush = null
        saveResolveCache(RESOLVE_FILE, resolveCache)
      }, 2000)
    }
    throw cause
  }, prio, deadline)).catch(error => {
    if (error?.message !== NO_MATCH) deliveryEvent('search-failed')
    throw error
  })
}

function ytWatch(id) {
  return 'https://www.youtube.com/watch?v=' + id
}

// Сколько роликов пробуем, прежде чем сдаться. Раньше перебирались все восемь
// кандидатов подряд: при ~10 с на попытку это давало 48 и 112 секунд ожидания.
const YT_TRY_MAX = Number(process.env.YT_TRY_MAX || 3)

/** Пробует id по очереди: удалённый/геоблокированный ролик не должен ронять воспроизведение. */
function tryIds(ids, run) {
  const queue = ids.filter(Boolean).slice(0, YT_TRY_MAX)
  return new Promise((resolve, reject) => {
    const next = (i) => {
      if (i >= queue.length) return reject(new Error('все кандидаты недоступны'))
      run(queue[i], (err, value) => {
        if (err) {
          if (err.code === 'YT_QUEUE_EXPIRED' || err.responseStarted || (err.transportExhausted && i + 1 === queue.length)) return reject(err)
          // Таймаут и сброс соединения не означают, что ролик умер до перезапуска.
          if (err.code === 'NOT_MUSIC') deadVideos.add(queue[i])
          return next(i + 1)
        }
        resolve(value)
      }, i + 1 < queue.length, i + 1 === queue.length)
    }
    next(0)
  })
}

/** Если кэш знал только один ролик и он умер — один раз переискиваем, уже без мёртвых. */
async function withFallback(artist, title, run, prio = YT_PRIO_PLAY, videoId = null, publishing = false, deadline = Infinity) {
  if (videoId) return new Promise((resolve, reject) => run(videoId, (err, value) => err ? reject(err) : resolve(value)))
  const attempt = selection => tryIds([selection.id, ...(selection.alt || [])], (id, done, more, allowNonMusic) => {
    run(id, (err, value) => {
      // Только завершённая запись файла меняет выбор, не извлечение ссылки.
      if (!err && publishing && id !== selection.id) {
        const winner = selection.alternatives?.find(row => row.id === id)
        const current = resolveCache[(artist + '|' + title).toLowerCase()]
        if (winner && current?.id === selection.id) rememberResolve(artist, title, winner)
      }
      done(err, value)
    }, more, allowNonMusic)
  })
  const hit = await ytPick(artist, title, prio, deadline)
  try {
    return await attempt(hit)
  } catch (e) {
    // «Не нашлось» — не повод искать второй раз: результат будет тот же, а
    // каждый круг стоит десятки секунд тишины.
    if (e?.code === 'YT_QUEUE_EXPIRED' || Date.now() >= deadline || e?.responseStarted || e?.transportExhausted || String((e && e.message) || e) === NO_MATCH) throw e
    if (hit.alt && hit.alt.length) throw e
    delete resolveCache[(artist + '|' + title).toLowerCase()]
    const fresh = await ytPick(artist, title, prio, deadline)
    return attempt(fresh)
  }
}

// Клиент YouTube для извлечения ссылки. Замер 2026-12-05: android — 2.9 с,
// клиент по умолчанию — 4.6 с на тот же ролик. Это ровно те секунды тишины,
// которые человек слушает перед первым звуком.
const YT_PLAYER_CLIENT = process.env.YT_PLAYER_CLIENT || ''

/**
 * Ошибка «ролик не из категории Music».
 *
 * Отдельным классом, а не текстом: tryIds по ней переходит к следующему
 * кандидату, как по мёртвому видео. Строкой это ломается — тексты ошибок
 * yt-dlp меняются.
 */
class NotMusicError extends Error {
  constructor(id) {
    super('не музыка: ' + id)
    this.code = 'NOT_MUSIC'
  }
}

/** Ссылка на аудио + расширение. Сначала android, при отказе — клиент по умолчанию. */
function ytExtractUrl(id, fmt, prio = YT_PRIO_PLAY, videoId = null, queue = null, deadline = Infinity, clientOpt = '', allowNonMusic = false) {
  // Формат задаёт CLI; живой процесс всегда берёт bestaudio m4a — этого достаточно
  // для воспроизведения и для «экономного» качества тоже (это тот же поток).
  function extractFailureCode(err) {
    if (['NOT_MUSIC', 'NO_ORIGINAL', 'YT_ID_MISMATCH', 'YT_QUEUE_EXPIRED', 'ENOENT', 'ECONNRESET', 'ETIMEDOUT', 'ENOTFOUND'].includes(err?.code)) return err.code
    if (/timeout|timed out|таймаут/i.test(err?.message)) return 'TIMEOUT'
    if (/ModuleNotFoundError|No module named/i.test(err?.message)) return 'PY_DEPENDENCY'
    if (/network|connection|certificate|HTTP Error/i.test(err?.message)) return 'NETWORK'
    return 'EXTRACT_FAILED'
  }
  const startedAt = Date.now()
  const ctx = playback.getStore()
  let admittedAt = startedAt
  let facts = {}
  const viaDaemon = () => ytLimiter.run(async () => {
    admittedAt = Date.now()
    deliveryEvent('extract-start', { queueMs: admittedAt - startedAt }, ctx)
    if (queue?.expired) throw Object.assign(new Error('Истёк срок ожидания в очереди'), { code: 'YT_QUEUE_EXPIRED' })
    if (queue && !queue.started) queue.controller ??= new AbortController()
    const envClient = typeof YT_PLAYER_CLIENT !== 'undefined' ? YT_PLAYER_CLIENT : ''
    const clientName = String(clientOpt || envClient || '').trim().toLowerCase()
    const daemonReq = clientName ? { id, webm: true, client: clientName } : { id, webm: true }
    const r = await extractor(prio).extract(daemonReq, queue?.controller?.signal)
    facts = {
      duration: Number.isFinite(r.duration) ? r.duration : null,
      category: r.categories?.includes('Gaming') ? 'Gaming' : r.categories?.length ? (isMusicCategory(r.categories) ? 'Music' : 'other') : null,
      idMatch: r.id ? r.id === (videoId || id) : null,
      original: r.noOriginal ? false : r.multi ? true : null,
      m4a: !!r.url && r.ext === 'm4a', webm: !!r.webm?.url,
    }
    if (queue?.expired) throw Object.assign(new Error('Истёк срок извлечения'), { code: 'YT_QUEUE_EXPIRED' })
    if (r.noOriginal) throw Object.assign(new Error('Не определена исходная дорожка'), { code: 'NO_ORIGINAL' })
    if (r.ok && r.id !== (videoId || id)) throw Object.assign(new Error('другой ролик YouTube'), { code: 'YT_ID_MISMATCH' })
    if (!r.ok || !r.url) {
      const msg = String(r.error || 'экстрактор: пусто')
      throw Object.assign(new Error(msg), /HTTP Error 403|\b403\b/.test(msg) ? { code: 'EBADLINK', httpStatus: 403 } : {})
    }
    // Категория приходит в том же ответе, что и ссылка, — бесплатно.
    //
    // Так фильтр «только музыка» и должен был работать с самого начала.
    // Первая версия спрашивала категорию ОТДЕЛЬНЫМ запросом к экстрактору
    // внутри уже занятого слота: живому python-процессу нечего было ответить,
    // он упирался в свой таймаут, слот освобождался, процесс перезапускался —
    // и так по кругу. Замер: /yt-url висел 120+ секунд вместо 4.4, в системе
    // висело 13 python-процессов. Один запрос вместо двух решил и то, и другое.
    // Автор может опубликовать музыку в People & Blogs. Метка отсеивает
    // случайные совпадения при поиске, но не отменяет явный выбор ролика.
    if (!allowNonMusic && id !== videoId && Array.isArray(r.categories) && r.categories.length && !isMusicCategory(r.categories)) {
      throw new NotMusicError(id)
    }
    if (queue) queue.started = true
    return { url: r.url, webm: r.webm?.id === id ? r.webm : undefined, multi: r.multi, ext: r.ext || 'm4a', client: 'daemon', categories: r.categories || [], ...(r.http_headers ? { headers: r.http_headers } : {}) }
  }, prio, deadline)
  const run = (client) => ytLimiter.run(() => new Promise((resolve, reject) => {
    if (queue?.expired) return reject(Object.assign(new Error('Истёк срок извлечения'), { code: 'YT_QUEUE_EXPIRED' }))
    const extra = client ? ['--extractor-args', 'youtube:player_client=' + client] : []
    execFile(pyBin(), ['-m', 'yt_dlp', '--no-warnings', '--no-playlist', '-f', fmt, ...extra,
      ...(typeof nodeJsRuntimeArgs === 'function' ? nodeJsRuntimeArgs() : []),
      '--print', '%(ext)s\t%(url)s', '--print', '%(http_headers)j', ytWatch(id)],
      { timeout: Math.max(1, Math.min(90000, deadline - Date.now())), signal: queue?.controller?.signal, windowsHide: true, env: { ...process.env, SSL_CERT_FILE: sslCertFile } },
      (err, stdout, stderr) => {
        if (queue?.expired) return reject(Object.assign(new Error('Истёк срок извлечения'), { code: 'YT_QUEUE_EXPIRED' }))
        if (err) {
          const text = String(stderr || '').split(/\r?\n/).find(line => line.startsWith(`ERROR: [youtube] ${id}:`)) || ''
          const unavailableReason = /not available in your country|not made this video available in your country/i.test(text) ? 'region'
            : /blocked .*copyright|copyright grounds|copyright claim/i.test(text) ? 'rights'
            : /video unavailable|video has been removed|private video/i.test(text) ? 'unavailable' : null
          if (videoId === id && unavailableReason) return reject(Object.assign(new Error('Ролик недоступен'), { unavailableReason }))
          return reject(new Error('Не удалось получить ссылку YouTube'))
        }
        const lines = String(stdout).split('\n').map((x) => x.trim()).filter(Boolean)
        const line = lines[0] || ''
        const cut = line.indexOf('\t')
        const ext = cut > 0 ? line.slice(0, cut) : ''
        const url = cut > 0 ? line.slice(cut + 1).trim() : ''
        if (!url) return reject(new Error('yt-dlp: пусто'))
        if (queue) queue.started = true
        let headers = null
        if (lines[1] && lines[1].startsWith('{')) { try { headers = JSON.parse(lines[1]) } catch { /* не JSON — без заголовков */ } }
        resolve({ url, ext, ...(headers && headers['User-Agent'] ? { headers } : {}) })
      })
  }), prio, deadline)
  return viaDaemon().catch((err) => {
    const code = extractFailureCode(err)
    deliveryEvent('extract-error', { code, ms: Date.now() - admittedAt }, ctx)
    console.log('[yt-extract]', JSON.stringify({ trace: ctx?.trace, code, ms: Date.now() - startedAt, ...facts }))
    if (['YT_QUEUE_EXPIRED', 'NOT_MUSIC', 'NO_ORIGINAL', 'YT_ID_MISMATCH'].includes(err.code)) throw err
    const forcedClient = clientOpt || (typeof YT_PLAYER_CLIENT !== 'undefined' ? YT_PLAYER_CLIENT : '')
    if (!forcedClient) return run('').then((x) => ({ ...x, client: 'default' }))
    return run(forcedClient).then((x) => ({ ...x, client: forcedClient })).catch(e => {
      if (e.unavailableReason || e.code === 'YT_QUEUE_EXPIRED') throw e
      return run('').then((x) => ({ ...x, client: 'default' }))
    })
  })
}

/** Положить прямую ссылку в кэш: живёт 3 часа, как у /yt-url. */
function rememberUrl(artist, title, url, videoId, id = videoId, headers = null) {
  if (!url) return
  const ckey = ytDirectKey(artist, title, videoId)
  if (ytUrlCache.size > 300) ytUrlCache.delete(ytUrlCache.keys().next().value)
  ytUrlCache.set(ckey, { url, id, ...(headers ? { headers } : {}), at: Date.now() })
}

function ytDirect(artist, title, prio = YT_PRIO_PLAY, videoId = null) {
  return withFallback(artist, title, (id, done, _more, allowNonMusic) => {
    ytExtractUrl(id, 'bestaudio[ext=m4a]/bestaudio', prio, videoId, null, Infinity, '', allowNonMusic)
      .then((x) => { rememberUrl(artist, title, x.url, videoId, id, x.headers); done(null, x.url) }, (e) => done(e))
  }, prio, videoId)
}

function ytFormat(quality) {
  return quality === 'eco' ? 'bestaudio[abr<=128]/bestaudio[ext=m4a]/bestaudio' : 'bestaudio[ext=m4a]/bestaudio'
}

/**
 * Ключ файлового кэша YouTube-трека — из cache-lru.mjs, чтобы его можно было
 * проверить тестом: качество входит в ключ, иначе «Эконом» и «Высокое» делят
 * один файл (см. ytCacheKey в tools/cache-lru.mjs).
 */

// Чистка после каждой загрузки — тот же объёмный LRU, что и по расписанию.
// (Раньше здесь был второй, независимый потолок 4000 МБ — два правила на один
// каталог конфликтовали: TTL 48 ч удалял то, что объёмное правило сохраняло.)
// Сколько потоков на один трек. Замер 2026-12-05: один коннект 2.4 МБ/с,
// четыре параллельных Range — 5.2 МБ/с. Замер прошлого чата (трек 4.3 МБ):
// 1 — 3.47, 4 — 6.40, 8 — 7.73, 16 — 8.43. Замер 2026-12-06 на этой сети:
// 1 — 2.22, 4 — 3.20, 8 — 3.38, 16 — 3.29 (канал ~3 МБ/с, разница между
// 4 и 8 в шуме). Восемь оставлены: на быстрой сети это +20%.
const YT_FETCH_PARALLEL = Number(process.env.YT_FETCH_PARALLEL || 4)
// Сколько даём SoundCloud-фолбэку внутри /yt-audio. У самого scSearch срок 45 с
// (там полноценный yt-dlp), а бюджет трека — 14 с: без отдельного срока
// «не нашлось» превращалось в 504 «грею». 4 с хватает на scsearch8: замер
// 2026-12-12 — ответ 1.5-2.5 с, а если дольше, то трека там всё равно нет.
const SC_FALLBACK_BUDGET_MS = Number(process.env.SC_FALLBACK_BUDGET_MS || 7000)
// Пауза перед повторным извлечением после 403 от CDN: короткая блокировка за
// частые запросы проходит за секунды, а полный путь через yt-dlp стоит 5-10 с.
const YT_403_PAUSE_MS = Number(process.env.YT_403_PAUSE_MS || 200)

// Только выбранный ролик: публикуем WebM после проверки полного файла.
async function ytWebmReserve(id, out, prio, deadline, attempt = 1, meta, sink, preferred = false, race = null) {
  const started = Date.now()
  const minRetryMs = 4000
  const report = (status, retry = false) => console.log('[yt-reserve]', JSON.stringify({
    trace: sink?.trace,
    attempt, status, retry, elapsedMs: Date.now() - started, remainingMs: Math.max(0, deadline - Date.now()),
  }))
  // Предпочтительный WebM пробуем только по свежим метаданным, без CLI.
  const compatible = m => m?.id === id && (m.format === '251' ||
    (/^251-\d+$/.test(m.format) && m.original === true && !!m.language)) && Number.isSafeInteger(m.size)
    && m.size >= 32768 && m.url?.startsWith('https://')
  if (preferred && !compatible(meta)) throw new Error('нет подходящего WebM')
  if (attempt === 1 && compatible(meta)) {
    const file = out.replace(/\.m4a$/, '.webm')
    const tmp = file + '.' + process.pid + '.stream.tmp'
    try {
      const direct = async () => {
        const left = Math.min(7500, deadline - Date.now())
        if (left < 1000) throw new Error('нет времени для WebM')
        // До первого блока действует бюджет старта, затем остаются лимит передачи и таймаут сокета.
        const controller = new AbortController()
        const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(30000), ...(race ? [race.signal] : [])])
        const startup = setTimeout(() => controller.abort(), left)
        await streamToResponse(meta.url, tmp, sink?.response, {
          webmSize: meta.size, signal, timeout: 3000, headerTimeout: 3000, claim: race?.claim, headers: meta.headers || null,
          onFirstByte() {
            if (sink?.response) {
              clearTimeout(startup)
              sink.started = true
            }
          },
          async refresh(start, cause) {
            if (preferred && !start) throw cause
            if (cause?.httpStatus) report('http-' + cause.httpStatus, true)
            if ((start && !meta.modified) || signal.aborted) throw new Error('нет версии WebM')
            const next = await Promise.race([
              extractor(prio).extract({ id, webm: true }),
              new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true })),
            ])
            const m = next.webm
            if (!next.ok || next.id !== id || !compatible(m) || m.format !== meta.format || m.language !== meta.language ||
                m.size !== meta.size || m.modified !== meta.modified) {
              throw new Error('изменилась версия WebM')
            }
            return m.url
          },
        }).finally(() => clearTimeout(startup))
        if (fs.statSync(tmp).size !== meta.size) throw new Error('неполный WebM')
        fs.renameSync(tmp, file)
      }
      if (race) await direct() // отдельный лимит raceCold; не ждём слот извлечения после отмены
      else await ytLimiter.run(direct, prio, deadline)
      report('stream-ok')
      return file
    } catch (err) {
      try { fs.rmSync(tmp, { force:true }) } catch {}
      if (race?.signal.aborted) throw err
      const status = err.httpStatus
      if (err.code === 'YT_QUEUE_EXPIRED') { report('budget'); throw err }
      report(status ? 'http-' + status : err.code === 'EBADLINK' ? 'stream-link' : err.code === 'ECONNRESET' ? 'reset' :
        /таймаут|не ответил за/i.test(err.message) || err.name === 'AbortError' ? 'timeout' : 'stream-failed')
      if (sink?.started) {
        sink.response.destroy()
        throw err
      }
      if (preferred) throw err
      // До первых байтов CLI заново извлечёт ссылку для того же ID.
    }
  }
  const numbered = compatible(meta) && meta.format !== '251'
  const wanted = numbered ? meta.format : '251'
  return ytLimiter.run(() => new Promise((resolve, reject) => {
    const timeout = Math.min(7500, deadline - Date.now())
    if (timeout < (attempt === 1 ? 1000 : minRetryMs)) return reject(new Error('нет времени для WebM'))
    const file = out.replace(/\.m4a$/, '.webm')
    const tmp = file + '.' + process.pid + '.tmp'
    execFile(pyBin(), ['-m', 'yt_dlp', '--ignore-config', '--no-warnings', '--no-playlist',
      '--quiet', '--socket-timeout', '3', '--retries', '1', '--extractor-retries', '0', '--no-simulate',
      ...(typeof nodeJsRuntimeArgs === 'function' ? nodeJsRuntimeArgs() : []),
      '--print', 'after_move:%(id)s %(format_id)s %(filesize)s %(language)s %(format_note)s', '-f', wanted, '-o', tmp, ytWatch(id)],
    { timeout, windowsHide:true, env:{...process.env, SSL_CERT_FILE:sslCertFile} }, (err, stdout, stderr) => {
      try {
        if (err) {
          // Наружу не передаём команду, ссылку, stderr или название трека.
          const text = String(stderr || err.message || '')
          const http = /HTTP(?: Error)?\s*:?\s*(\d{3})\b/i.exec(text)?.[1]
          const status = err.killed ? 'deadline' : http ? 'http-' + http
            : /timed out|ETIMEDOUT/i.test(text) ? 'timeout'
            : /ECONNRESET|ConnectionReset|10054|connection reset/i.test(text) ? 'reset'
            : 'extractor'
          throw Object.assign(new Error('WebM: ' + status), { reserveStatus: status })
        }
        const [actual, format, size, language, ...note] = String(stdout).trim().split(/\s+/)
        if (numbered && (language !== meta.language || !/\boriginal\b/i.test(note.join(' ')))) throw new Error('не оригинал WebM')
        if (actual !== id || format !== wanted || !(Number(size) >= 32768) || fs.statSync(tmp).size !== Number(size)) throw new Error('неверный WebM')
        const header = Buffer.alloc(4)
        const fd = fs.openSync(tmp, 'r')
        try { fs.readSync(fd, header, 0, 4, 0) } finally { fs.closeSync(fd) }
        if (header.readUInt32BE() !== 0x1a45dfa3) throw new Error('не WebM')
        fs.renameSync(tmp, file)
        resolve(file)
      } catch (error) { reject(error) }
      finally {
        for (const name of [tmp, tmp + '.part']) try { fs.rmSync(name, {force:true}) } catch {}
      }
    })
  }), prio, deadline).then(file => {
    report('ok')
    return file
  }, async error => {
    const status = error.reserveStatus || (error.message === 'нет времени для WebM' ? 'budget'
      : error.code ? 'file' : 'validation')
    const delay = 300
    const temporary = /^(http-(403|408|500|502|503|504)|timeout|reset|deadline)$/.test(status)
    const retry = attempt === 1 && temporary && deadline - Date.now() >= minRetryMs + delay
    report(status, retry)
    if (!retry) throw error
    // Отпускаем слот на паузу; после очереди снова сверяем общий срок.
    await new Promise(resolve => setTimeout(resolve, delay))
    return ytWebmReserve(id, out, prio, deadline, 2, numbered ? meta : undefined)
  })
}

function ytDownloadViaYtdlp(id, out, quality, done, prio = YT_PRIO_PLAY, trace, hasAlternative = false, deadline = Date.now() + 14000) {
  const queuedAt = Date.now()
  ytLimiter.run(() => new Promise((resolve, reject) => {
    const startedAt = Date.now()
    if (trace) trace.ytdlpQueueMs = startedAt - queuedAt
    const timeout = deadline - startedAt
    if (timeout <= 0) return reject(Object.assign(new Error('Истёк срок загрузки'), { code: 'YT_QUEUE_EXPIRED' }))
    // Резерв вызывается после отказа прямой m4a от дефолтного клиента. Без смены
    // клиента yt-dlp запрашивает тот же формат у того же API и ловит тот же 403
    // (замер 2026-12-26: RDYrsBm8McM — default дал 403 за 5.6 с, visionos скачал
    // файл за 1 с на 2.2 МБ/с). Клиент переопределяется через YT_YTDLP_CLIENT.
    const client = String(process.env.YT_YTDLP_CLIENT || 'visionos').trim()
    const args = ['-m', 'yt_dlp', '--ignore-config', '--no-warnings', '--no-playlist', '--no-continue',
      ...(client ? ['--extractor-args', 'youtube:player_client=' + client] : []),
      ...(typeof nodeJsRuntimeArgs === 'function' ? nodeJsRuntimeArgs() : []),
      '-f', ytFormat(quality), '-o', out]
    args.push('--retries', hasAlternative ? '0' : '1', '--socket-timeout', '8')
    execFile(pyBin(), [...args, ytWatch(id)],
      { timeout, windowsHide: true, env: { ...process.env, SSL_CERT_FILE: sslCertFile } },
      (err, _stdout, stderr) => {
        if (trace) trace.ytdlp = Date.now() - startedAt
        if (err?.killed) return reject(Object.assign(new Error('Истёк срок загрузки'), { code: 'YT_QUEUE_EXPIRED' }))
        if (err) {
          const detail = String(stderr || err.message || 'yt-dlp').split(/\r?\n/).filter(Boolean).slice(-2).join(' ').slice(0, 200)
          console.log('[yt-ytdlp] сбой: ' + id + ' ' + (Date.now() - startedAt) + 'ms ' + detail)
          if (/sign in to confirm your age|age.restricted/i.test(detail)) {
            return reject(Object.assign(new Error(detail), { unavailableReason: 'age' }))
          }
          return reject(new Error(detail))
        }
        if (!fs.existsSync(out)) return reject(new Error('yt-dlp: файл не создан'))
        resolve(out)
      })
  }), prio, deadline).then(file => done(null, file), err => done(err))
}

/**
 * Файл трека в дисковый кэш.
 *
 * Почему не просто yt-dlp. Замер 2026-12-05: из 6.3 с холодного трека ~4.6 с —
 * это извлечение ссылки и только ~1 с — сама закачка. При этом прогрев уже
 * складывал ссылку в кэш, но /yt-audio её не читал и гонял yt-dlp заново.
 * Теперь берём готовую ссылку и качаем её параллельными Range-запросами;
 * yt-dlp остаётся фолбэком на случай протухшей ссылки или не-m4a формата.
 */
// sink — необязательный «приёмник»: получив ссылку, ytDownload отдаёт её
// наружу ДО закачки. Так /yt-audio играет прогрессивно даже на холодном
// треке: замер 2026-12-12 показал, что первый байт приходил ровно тогда,
// когда файл докачан (4.9 с), хотя ссылка была уже на 1.5 с. Если sink
// вернул true, он забрал отдачу себе и файл пишет сам — второго писателя
// в тот же файл быть не должно.
function ytDownload(artist, title, out, quality, prio = YT_PRIO_PLAY, sink = null, warm = null, videoId = null, until = Infinity) {
  // Поиск ролика идёт ДО колбэка withFallback, поэтому раньше он вообще не
  // попадал в трейс: «10 секунд» раскладывались на extract+fetch, которых
  // было меньше. Теперь отсчёт от входа, а время поиска — отдельная стадия.
  const tSearch = Date.now()
  // Имена из yt-budget.mjs + фолбэк с теми же формулами: тесты вырезают ytDownload целиком в vm без импортов.
  const ytEnv = (typeof process !== 'undefined' && process.env) || {}
  const directBudget = typeof ytDirectBudget === 'function' ? ytDirectBudget(prio) : Number(prio >= 5 ? (ytEnv.YT_WARM_DIRECT_BUDGET || 60000) : (ytEnv.YT_DIRECT_BUDGET || 14000))
  const chainBudget = typeof ytChainBudget === 'function' ? ytChainBudget(prio) : Number(prio >= 5 ? (ytEnv.YT_WARM_AUDIO_BUDGET || 90000) : (ytEnv.YT_AUDIO_BUDGET || 26000))
  // Полная цепочка (поиск + прямая ссылка + yt-dlp резерв) — до 26 с.
  // Прямым попыткам (m4a/WebM) отводим свой потолок, чтобы остаток гарантированно
  // достался резерву yt-dlp, а одиночное скачивание ограничено 8 с на URL ниже.
  const chainUntil = Math.min(until, tSearch + chainBudget)
  const expires = Math.min(chainUntil, tSearch + directBudget)
  const expired = () => Object.assign(new Error('Истёк срок запуска'), { code: 'YT_QUEUE_EXPIRED', budgetExpired: true })
  const queue = videoId && !warm ? { waiters: 0, started: false, expired: false } : null
  let previousEnd = tSearch, attemptNo = 0
  const job = withFallback(artist, title, (id, complete, hasAlternative, allowNonMusic) => {
    const attemptStart = Date.now()
    if (attemptStart >= expires) return complete(expired())
    const done = (err, value) => {
      previousEnd = Date.now()
      console.log('[yt-timing]', JSON.stringify({ trace: sink?.trace, attempt: attemptNo, searchWaitMs: trace.search, extractMs: trace.extract, fetchMs: trace.fetch, attemptMs: previousEnd - attemptStart, totalMs: previousEnd - tSearch, ytdlpQueueMs: trace.ytdlpQueueMs, ytdlpMs: trace.ytdlp, failed: !!err }))
      complete(err, value)
    }
    attemptNo++
    const waitForPick = attemptStart - previousEnd
    let reserveTried = false
    const ckey = ytDirectKey(artist, title, videoId)
    const preferences = (globalThis.__ytWebmUntil ||= new Map())
    const exact = videoId && id === videoId && out.endsWith('.m4a')
    const prefer = exact && preferences.get(id) > Date.now()
    if (exact && !prefer) preferences.delete(id)
    const hit = !prefer && ytUrlCache.get(ckey)
    const ready = hit && (exact || hit.id === id) && Date.now() - hit.at < 3 * 3600 * 1000 ? hit.url : ''
    // Стадии по отдельности: без них «10 секунд» не разложить на причины.
    const t0 = tSearch
    const trace = { search: Date.now() - tSearch, cache: 0, extract: 0, fetch: 0, ytdlp: 0, host: '', kb: 0, client: '' }
    // Откуда взят ролик: 'каталог' (YouTube Music) или 'видео' (каскад).
    trace.src = ytSearchSrc.get((artist + '|' + title).toLowerCase()) || ''
    trace.search = waitForPick
    const finish = async () => {
      // Тело в try: раньше хаб падал от необработанного reject в фоновой
      // цепочке. Теперь функция асинхронная, и это стало бы легче повторить.
      try {
      evictYtCache(path.dirname(out))
      // Громкость меряем сразу при скачивании, а не при проигрывании.
      // Замер 2026-12-06: медиана -7.7 LUFS при норме -14, разброс 11 дБ,
      // поэтому без поправки каждый следующий трек играет громче предыдущего.
      // 0.76 с на трек: на прогреве это бесплатно, на холодном пути заметно.
      let loud = null
      try { loud = await measureLoudness(out, { ffmpeg: C.paths.ffmpeg }) } catch { loud = null }
      // Паспорт: какой ролик скачан. Без него чужой ролик под правильным именем
      // живёт в кэше вечно — починка ранжирования такой файл не заменяет.
      try {
        fs.writeFileSync(out + '.json', JSON.stringify({
          id, v: RESOLVE_VERSION, at: Date.now(),
          lufs: loud ? loud.lufs : null,
          tp: loud ? loud.peakDbfs : null,
        }))
      } catch { /* не критично */ }
      const total = Date.now() - t0
      if (total > 2500) console.log('[yt] ' + artist + ' - ' + title + ': ' + total + 'ms ' + JSON.stringify(trace))
      done(null, out)
      } catch (e) {
        // Сбой замера или записи паспорта не должен отменять уже скачанный файл.
        try { done(null, out) } catch { /* обработчик уже снят */ }
      }
    }
    const viaYtdlp = () => {
      if (sink?.trace) console.log('[delivery]', JSON.stringify({ trace: sink.trace, stage: 'ytdlp', at: Date.now() }))
      try { fs.rmSync(out, { force: true }) } catch { /* чистить нечего */ }
      const t = Date.now()
      // Свой бюджет резерва (≥12 с), а не остаток expires прямого пути.
      ytDownloadViaYtdlp(id, out, quality, (err) => {
        trace.ytdlpTotalMs = Date.now() - t
        if (err) return done(Object.assign(err, { transportExhausted: true }))
        finish().catch(() => {})
      }, prio, trace, hasAlternative, Math.min(chainUntil, Date.now() + Number(process.env.YT_YTDLP_BUDGET || 12000)))
    }
    // Извлечь ссылку на аудио и запомнить её (живёт 3 часа: повторный клик,
    // перемотка и возврат к треку больше не платят за извлечение).
    let webmMeta, multi = false
    let activeHeaders = (hit && hit.headers) || null
    let clientCursor = 0
    const extractUrl = (client = '') => {
      const t = Date.now()
      const extractUntil = typeof ytExtractDeadline === 'function' ? ytExtractDeadline(prio, Date.now(), expires) : (prio >= 5 ? Math.max(expires, Date.now() + directBudget) : expires)
      return ytExtractUrl(id, ytFormat(quality), prio, videoId, queue, extractUntil, client, allowNonMusic).then((x) => {
        if (Date.now() >= expires) throw expired()
        activeHeaders = x.headers || null
        webmMeta = x.webm ? { ...x.webm, headers: x.webm.headers || activeHeaders } : undefined
        multi ||= !!x.multi
        trace.extract = Date.now() - t
        trace.client = x.client || ''
        trace.host = /^https:\/\/([a-z0-9.-]+)\//i.exec(x.url)?.[1] || ''
        if (x.ext && x.ext !== 'm4a') throw new Error('не m4a: ' + x.ext)
        rememberUrl(artist, title, x.url, videoId, id, activeHeaders)
        return x.url
      })
    }
    // watchdog: рвать ли соединение, если нода отдаёт меньше 500 КБ за 2 с.
    const download = async (url, options) => {
      options.deadline = Math.min(expires, Date.now() + Number(process.env.YT_FETCH_BUDGET || 8000))
      options.headers = options.headers || activeHeaders
      options.started = () => warm?.started || sink?.started
      if (!warm) return parallelFetch(url, out, options)
      const tmp = out + '.' + process.pid + '.warm'
      const attempt = { file: tmp, end: 0, size: 0 }
      warm.attempt = attempt
      try {
        const result = await parallelFetch(url, tmp, {
          ...options,
          onPrefix(end, size) { attempt.end = end; attempt.size = size },
        })
        if (!result.bytes) throw new Error('пустой файл')
        fs.renameSync(tmp, out)
        attempt.file = out
        return result
      } catch (e) {
        warm.attempt = null
        try { fs.rmSync(tmp, { force: true }) } catch { /* файл уже убран */ }
        throw e
      }
    }
    const fetchUrl = (url, watchdog) => {
      const t2 = Date.now()
      return download(url, {
        parallel: Number(process.env.YT_FETCH_PARALLEL || 0) || undefined,
        headers: activeHeaders,
        failFastProbe: true,
        headerMs: 3000,
        timeout: 30000,
        // Переезд на другую ноду делает хаб (ниже, через новую ссылку), а не
        // модуль: повтор по той же ссылке приходит на тот же rr-хост.
        retries: 0,
        // Сторож только на первой попытке. Если медленный весь канал, а не
        // одна нода, рвать бессмысленно — второй попытке его уже не даём.
        ...(watchdog ? {} : { stallMs: 0 }),
      }).then((r) => {
        trace.fetch = Date.now() - t2
        trace.kb = Math.round(r.bytes / 1024 / (Math.max(1, trace.fetch) / 1000))
        // Плохая нода: сколько раз пришлось переподключиться. Без этого
        // в логе не видно, что детект вообще сработал.
        if (r.restarts) trace.retry = r.restarts
        return r
      })
    }
    // Плохая нода. Повтор по той же ссылке ведёт на тот же rr-хост, поэтому
    // просим НОВУЮ ссылку: извлечение стоит ~1.4 с против 30 с ожидания
    // таймаута. Сработало ли — видно по trace.host и trace.retryExtract.
    // Узел rrN---...googlevideo.com может молчать или сбрасывать соединение, а соседний
    // сервер того же кластера принимает ту же подписанную ссылку и отдаёт 302 на живой
    // кэш (проверено на падавших роликах: rr5 молчал 4–8 с, rr2 отдал трек за 2.2–2.7 с).
    // Это тот же ролик и тот же файл — без смены клиента и переизвлечения ссылки.
    const mirrorUrls = (base) => {
      const m = /^(https?:\/\/)rr(\d+)(---[a-z0-9.-]+\.googlevideo\.com)(\/.*)$/i.exec(String(base || ''))
      if (!m) return []
      const list = []
      for (const n of [2, 6, 1, 3]) {
        if (n !== Number(m[2])) list.push(m[1] + 'rr' + n + m[3] + m[4])
      }
      return list
    }
    const isTransportFail = (e) => {
      const code = e?.code || ''
      return code === 'ECONNRESET' || code === 'ETIMEDOUT' || code === 'ESLOWNODE' || code === 'EBADLINK' || code === 'EPIPE' || code === 'ERANGE' || /не ответил за|timed out|read ECONNRESET/i.test(String(e?.message || ''))
    }
    let mirrorsTried = false
    let lastDirectUrl = ''
    const tryMirrors = async (base) => {
      if (mirrorsTried || !base) return null
      const list = mirrorUrls(base)
      if (!list.length) return null
      mirrorsTried = true
      const untilMirror = Math.min(expires, Date.now() + 7500)
      for (const mUrl of list.slice(0, 3)) {
        if (Date.now() >= untilMirror || sink?.started || warm?.started || sink?.response?.headersSent) return null
        trace.mirror = mUrl.split('/')[2]
        try {
          if (sink) {
            const took = await sink(mUrl, { headers: activeHeaders, headerTimeout: 2200 })
            if (took) return { bytes: 1, parallel: 0, restarts: 0, viaSink: true }
          } else {
            const r = await download(mUrl, { parallel: Number(process.env.YT_FETCH_PARALLEL || 0) || undefined, headers: activeHeaders, failFastProbe: true, headerMs: 2200, timeout: 15000, retries: 0, stallMs: 0 })
            if (r?.bytes) { trace.fetch = Date.now() - t0; return r }
          }
        } catch (mErr) {
          if (sink?.started || warm?.started || sink?.response?.headersSent || mErr?.code === 'YT_QUEUE_EXPIRED') throw mErr
        }
      }
      return null
    }
    const viaDirect = () => extractUrl()
      .then(async (url) => {
        lastDirectUrl = url
        if (sink?.race && !videoId && !multi && webmMeta?.id === id && out.endsWith('.m4a')) {
          const deadline = expires - 250
          const preferWebm = preferences.get('catalog') > Date.now()
          try {
            const result = await sink.race(
              async options => {
                if (!await sink(url, { ...options, headers: options?.headers || activeHeaders })) throw new Error('поток уже занят')
                return { bytes: 1, viaSink: true }
              },
              async options => ({webm: await ytWebmReserve(id, out, prio, deadline, 1, webmMeta && !webmMeta.headers ? { ...webmMeta, headers: options?.headers || activeHeaders } : webmMeta, sink, true, options)}),
              preferWebm,
            )
            if (result.webm) {
              ytUrlCache.delete(ckey)
              // Два выигрыша WebM подряд меняют порядок только на минуту.
              if (!preferWebm && preferences.get('last-webm') > Date.now()) preferences.set('catalog', Date.now()+60000)
              preferences.set('last-webm', Date.now()+60000)
            } else {
              preferences.delete('last-webm')
              preferences.delete('catalog')
            }
            return result
          } catch (error) {
            // Оба прямых формата уже испытаны. Дальше только штатный CLI того же ID.
            throw Object.assign(error, { directTried: true })
          }
        }
        if (prefer && webmMeta && !warm?.started && !sink?.started) {
          const deadline = expires - 3000
          if (deadline > Date.now() + 1000) {
            reserveTried = true
            try {
              const webm = await ytWebmReserve(id, out, prio, deadline, 1, webmMeta, sink, true)
              ytUrlCache.delete(ckey)
              return { webm }
            } catch (err) {
              preferences.delete(id)
              if (sink?.started || warm?.started) throw err
              // Быстрая проба без CLI не исчерпывает штатный резерв после отказа M4A.
              reserveTried = false
            }
          }
        }
        // Прогрессивная отдача: ссылка есть, значит первые байты можно отдать
        // сейчас, а не после полной закачки. sink сам пишет файл и отвечает.
        if (sink) {
          try {
            const took = await sink(url, { headers: activeHeaders })
            if (took) return { bytes: 1, parallel: 0, restarts: 0, viaSink: true }
          } catch (e) {
            // sink не справился (не отдал ни байта): идём обычным путём.
            // Если он успел отправить заголовки, он бросает сам — здесь
            // решения о res нет, res живёт в /yt-audio.
            trace.sinkErr = 'stream-failed'
            if (sink.started) throw e
            if (isTransportFail(e)) throw e
          }
        }
        return fetchUrl(url, true)
      })
      .catch(async (e) => {
        const http = e?.httpStatus || /(?:CDN ответил |HTTP )(\d{3})\b/.exec(e?.message)?.[1]
        const status = http ? 'http-' + http : e?.unavailableReason || (e?.code === 'ECONNRESET' ? 'reset' :
          /таймаут|не ответил за|timed out/i.test(e?.message) || e?.code === 'ENOHEADERS' ? 'timeout' : 'failed')
        console.log('[yt-attempt]', JSON.stringify({ trace: sink?.trace, stage: sink?.started && reserveTried ? 'webm' : webmMeta || trace.client ? 'm4a' : 'extract', status, elapsedMs: Date.now()-t0, code: e?.code || '', msg: String(e?.message || '').slice(0, 90), started: !!sink?.started }))
        if (sink?.started || warm?.started || sink?.response?.headersSent) throw e
        if (e?.directTried) {
          const mRes = await tryMirrors(lastDirectUrl).catch((err) => { if (sink?.started || warm?.started || sink?.response?.headersSent) throw err; return null })
          if (mRes) return mRes
          // Гонка уже проверила оба формата на одной ссылке. Если зеркала той же
          // ссылки тоже ответили 403/обрывом, прежде чем уходить в CLI, берём
          // свежую ссылку другого клиента (visionos) — как делает ветка ниже,
          // до которой directTried раньше не доходил (throw e).
          if (isTransportFail(e) && !multi && Date.now() + 2500 < expires &&
              !(sink?.started || warm?.started || sink?.response?.headersSent)) {
            try {
              trace.retryExtract = 1
              return await extractUrl('visionos').then(url => fetchUrl(url, false))
            } catch (err) {
              if (sink?.started || warm?.started || sink?.response?.headersSent || err?.code === 'YT_QUEUE_EXPIRED') throw err
            }
          }
          throw e
        }
        if (e?.unavailableReason || (reserveTried && sink?.started)) throw e
        if (isTransportFail(e)) {
          const mRes = await tryMirrors(lastDirectUrl).catch((err) => { if (sink?.started || warm?.started || sink?.response?.headersSent) throw err; return null })
          if (mRes) return mRes
        }
        // EBADLINK — CDN не принял ссылку (403/410): она протухла или её выдал
        // не тот клиент. Повтор по той же ссылке даст тот же отказ, поэтому
        // просим новую — это ~1.5 с против 5-10 с у yt-dlp.
        if (!e || (e.code !== 'ESLOWNODE' && e.code !== 'EBADLINK')) throw e
        if (Date.now() >= expires) throw expired()
        ytUrlCache.delete(ckey)
        // До первой выдачи байтов можно сменить контейнер, но не ролик.
        const catalogReserve = !videoId && webmMeta?.id === id && out.endsWith('.m4a')
        if ((exact || catalogReserve) && !reserveTried && !warm?.started && !sink?.started && !sink?.response?.headersSent) {
          try {
            reserveTried = true
            if (multi && !webmMeta) throw e
            // У каталожной записи с одной дорожкой после прямого WebM сразу пробуем обычный yt-dlp.
            const webm = await ytWebmReserve(id, out, prio, expires - 250, 1, webmMeta, sink, catalogReserve && !multi)
            if (preferences.size >= 256) preferences.delete(preferences.keys().next().value)
            preferences.set(id, Date.now() + 10 * 60 * 1000)
            return { webm }
          } catch (reserveError) {
            if (reserveError.code === 'YT_QUEUE_EXPIRED') throw reserveError
            if (sink?.started || warm?.started || sink?.response?.headersSent) throw e
            if (catalogReserve && !multi) {
              reserveTried = false
              throw reserveError
            }
            // Повтор M4A имеет смысл только до истечения общего бюджета.
            if (Date.now() + 3000 >= expires) throw e
          }
        }
        // 403 бывает и кратковременной блокировкой за частые запросы (замер
        // 2026-12-12: серия холодных треков подряд даёт 403 на все, через
        // минуту проходит). Одна пауза дешевле, чем сразу yt-dlp на 5 с.
        let nextClient = ''
        if (e.code === 'EBADLINK' || Number(http) === 403) {
          // 403 CDN: mweb без PO-токена не отдаёт форматы, tv просит перезагрузку страницы
          // (проверено запросами 2026-12-26). Рабочий без токена клиент — visionos.
          const clients = String(process.env.YT_ROTATE_CLIENTS || 'visionos').split(',').map((s) => s.trim()).filter(Boolean)
          if (clients.length) nextClient = clients[clientCursor++ % clients.length]
          if (Date.now() + YT_403_PAUSE_MS >= expires) throw expired()
          await new Promise((r) => setTimeout(r, Math.min(YT_403_PAUSE_MS, 200)))
        }
        trace.retryExtract = 1
        return extractUrl(nextClient).then((url) => fetchUrl(url, false))
      })
    // Ссылки в кэше нет — это обычный холодный старт, а не сбой. Раньше здесь
    // создавался заранее отклонённый промис, и каждая холодная загрузка писала
    // в трейс «ссылки в кэше нет»: настоящий сбой в логе выглядел как рутина.
    if (ready && queue) queue.started = true
    const fromCache = ready
      ? (() => { const t = Date.now(); return download(ready, { parallel: Number(process.env.YT_FETCH_PARALLEL || 0) || undefined, headers: activeHeaders, timeout: 30000, retries: 0, failFastProbe: true, headerMs: 3000 }).then((r) => { trace.cache = Date.now() - t; if (r.restarts) trace.retry = r.restarts; return r }) })()
      : null
    const chain = fromCache
      ? fromCache.catch(async (e) => {
        trace.err = e.httpStatus ? 'http-' + e.httpStatus : 'cached-fetch-failed'
        ytUrlCache.delete(ckey)
        if (e.code === 'YT_QUEUE_EXPIRED' || Date.now() >= expires) throw expired()
        if (isTransportFail(e) && !(sink?.started || warm?.started || sink?.response?.headersSent)) {
          const mRes = await tryMirrors(ready).catch(() => null)
          if (mRes) return mRes
        }
        return viaDirect()
      })
      : viaDirect()
    chain
      // finish() не должен валить цепочку: ниже её .catch зовёт viaYtdlp()
      // и перекачивал бы уже успешно скачанный файл из-за сбоя замера громкости.
      .then((r) => {
        if (r?.webm) {
          if (!videoId) fs.writeFileSync(r.webm + '.json', JSON.stringify({ id, v: RESOLVE_VERSION, at: Date.now() }))
          done(null, r.webm)
          try { evictYtCache(path.dirname(r.webm)) } catch { /* готовый файл уже опубликован */ }
          return
        }
        if (!r?.bytes) throw new Error('пустой файл')
        return finish().catch(() => {})
      })
      .catch(async (e) => {
        if ((e?.code === 'YT_QUEUE_EXPIRED' && !e.budgetExpired) || e?.code === 'YT_ID_MISMATCH') return done(e)
        ytUrlCache.delete(ckey)
        if (!videoId && (sink?.started || warm?.started || sink?.response?.headersSent)) return done(Object.assign(e, { responseStarted: true }))
        if (e?.unavailableReason || e?.code === 'NOT_MUSIC' || e?.code === 'NO_ORIGINAL') return done(e)
        if (Date.now() >= chainUntil) return done(expired())
        if (multi || reserveTried) return done(e)
        if (!mirrorsTried && isTransportFail(e)) {
          const mRes = await tryMirrors(lastDirectUrl || ready).catch((err) => { if (sink?.started || warm?.started || sink?.response?.headersSent) return null; throw err })
          if (mRes) {
            if (mRes.webm) { done(null, mRes.webm); return }
            if (mRes.viaSink) { done(null, out); return }
            return finish().catch(() => {})
          }
        }
        trace.err2 = 'download-failed'
        // Раньше сбой был невидим: finish() логировал только успех.
        // Трейс и на сбое: без него не видно, сработал ли детект плохой ноды и
        // переезд на новую ссылку (retry, retryExtract, host).
        console.log('[yt] сбой скачивания: ' + artist + ' - ' + title + ': ' + trace.err2 + ' за ' + (Date.now() - t0) + 'ms ' + JSON.stringify(trace))
        viaYtdlp()
      })
  }, prio, videoId, true, chainUntil)
  if (queue) job.playQueue = queue
  return job
}

const DISLIKES_FILE = path.join(path.dirname(FEATURES), 'dislikes.json')

/**
 * Журнал событий + ручные дизлайки из data/dislikes.json.
 *
 * Баг, который это лечит: ручной дизлайк учитывался ТОЛЬКО как фильтр выдачи
 * (filterDisliked), а в профиль вкуса не попадал вообще. Пользователь говорил
 * «не надо этого артиста», выдача это соблюдала, но центроид оставался прежним —
 * и алгоритм продолжал подсовывать похожих.
 *
 * Само преобразование живёт в rank.mjs (withManualDislikes), чтобы его можно было
 * покрыть тестом: вес дизлайка -2 применяют уже buildProfile/buildProfiles.
 */
function eventsWithDislikes(events) {
  return withManualDislikes([...(events || []), ...downloadEvents()], readDislikes())
}

const DOWNLOADS_FILE = path.join(DATA_DIR, 'downloads.json')
function readDownloads() {
  const list = readJsonList(DOWNLOADS_FILE)
  return Array.isArray(list)
    ? list.filter((x) => x && x.artist && x.title && Number.isFinite(Number(x.ts)))
    : []
}
/**
 * Успешное скачивание — такой же явный сигнал вкуса, как лайк: человек сам
 * сохранил трек в библиотеку. Отдаём его в профиль синтетическим like-событием,
 * чтобы волна учитывала скачанное сразу, а не только после прослушивания.
 */
function downloadEvents(now = Date.now()) {
  const seen = new Set()
  const out = []
  for (const d of readDownloads()) {
    const ts = Number(d.ts)
    if (now - ts > 90 * 86400000) continue
    const key = trackKey(d.artist, d.title)
    if (seen.has(key)) continue
    seen.add(key)
    out.push({ type: 'like', artist: d.artist, title: d.title, ts, download: true })
  }
  return out
}
function recordDownload(artist, title) {
  const a = String(artist || '').replace(/\s+/g, ' ').trim()
  const t = String(title || '').replace(/\s+/g, ' ').trim()
  if (!a || !t) return
  const key = trackKey(a, t)
  const list = readDownloads().filter((x) => trackKey(x.artist, x.title) !== key)
  list.push({ artist: a, title: t, ts: Date.now() })
  writeJsonAtomic(DOWNLOADS_FILE, list.slice(-500))
}

function readDislikes() {
  const list = readJsonList(DISLIKES_FILE)
  if (!list.length) return list
  // Штамп уже посчитан readJsonList; не делаем ещё 2–3 statSync на вызов.
  const stamp = globalThis.__jsonListCache?.get(DISLIKES_FILE)?.stamp || `${list.length}`
  const cache = (globalThis.__dislikesRead ||= { stamp: '', list: null })
  if (cache.stamp === stamp && cache.list) return cache.list
  let fallbackTs = Date.now()
  const mtime = Math.floor(Number(String(stamp).split(':')[0]))
  if (Number.isFinite(mtime) && mtime > 0) fallbackTs = mtime
  const res = withFallbackTimestamps(list, fallbackTs)
  if (res.changed) writeDislikes(res.list)
  else { cache.stamp = stamp; cache.list = res.list }
  return res.list
}
function writeDislikes(list) { if (globalThis.__dislikesRead) { globalThis.__dislikesRead.stamp = ''; globalThis.__dislikesRead.list = null } writeJsonAtomic(DISLIKES_FILE, list.slice(0, 500)) }
/**
 * Канонический ключ дизлайка для дедупликации и удаления.
 *
 * Три уровня в одном списке: трек (без scope, старый формат), артист и язык.
 * Префикс обязателен: без него дизлайк артиста «HYUK» и трек «HYUK — …» с тем же
 * именем считались бы одним и тем же.
 */
function dislikeIdentity(x) {
  const scope = String((x && x.scope) || '').trim().toLowerCase()
  if (scope === 'artist') return 'artist|' + normStr(x.artist)
  if (scope === 'lang') return 'lang|' + String(x.lang || '').trim().toLowerCase()
  return 'track|' + dislikeKeyOf(x && x.artist, x && x.title)
}
/**
 * Отсев по дизлайкам: трек, артист и язык — в одном месте (tools/dislikes.mjs).
 * Язык определяется тем же trackLang, что и в волне, иначе фильтр и профиль
 * расходились бы в том, какой язык у трека.
 */
function filterDisliked(list) {
  return filterSnoozed(filterByDislikes(list, readDislikes(), trackLang), readSnoozes())
}

// ── «Не сейчас», «реже/чаще», внешние источники (2.3.0) ─────────────────────
const SNOOZE_FILE = path.join(path.dirname(FEATURES), 'snoozes.json')
const TUNING_FILE = path.join(path.dirname(FEATURES), 'artist-tuning.json')
const EXTERNAL_FILE = path.join(path.dirname(FEATURES), 'external-sources.json')
const EXTERNAL_CACHE_TTL = 60 * 60 * 1000

function readSnoozes() {
  return activeSnoozes(readJsonList(SNOOZE_FILE), Date.now())
}
function writeSnoozes(list) {
  // Просроченные не копим: файл — только то, что реально скрыто сейчас.
  writeJsonAtomic(SNOOZE_FILE, activeSnoozes(list, Date.now()))
}
function readArtistTuning() { return readJsonList(TUNING_FILE) }
function writeArtistTuning(list) { writeJsonAtomic(TUNING_FILE, list) }

/** Cooldown артистов с учётом ручного «чаще»: явное желание сильнее автоштрафа. */
function waveArtistCooldowns(events, now = Date.now()) {
  try {
    const map = artistCooldownPenalties(events, { now })
    // Скипы (включая быстрые) тоже утомляют артиста: 2 разных трека за 6 ч —
    // пауза 12 ч. Ручное «чаще» ниже снимает и этот штраф.
    for (const key of skippedArtistCooldowns(events, { now }).keys()) {
      if (!map.has(key)) map.set(key, ARTIST_COOLDOWN_PENALTY)
    }
    const more = new Set()
    for (const x of readArtistTuning()) if (x && x.action === 'more') more.add(artistGroupKey(x.artist))
    for (const key of more) map.delete(key)
    return map
  } catch { return new Map() }
}

/**
 * Автоматический фильтр по позитивному профилю: история + онбординг
 * (жанры/артисты/треки) + плейлисты. Если человек ничего не выбрал и ещё
 * ничего не слушал, фильтр не срабатывает (пустой профиль не режем).
 */
function waveTasteFilter({ db = null, events = [], extraTracks = [] } = {}) {
  try {
    const catalogRows = db ? matrixFor(db).meta : []
    const rawChoice = readChoice(path.join(DATA_DIR, 'onboarding.json'))
    const choice = rawChoice && db
      ? { ...rawChoice, tags: resolveChoiceTags(db, rawChoice), artists: rawChoice.artists || [] }
      : rawChoice
    let playlists = []
    try { playlists = listCatalogPlaylists() } catch { playlists = [] }
    return buildTasteFilter({ events, choice, playlists, catalogRows, extraTracks })
  } catch { return null }
}

function isCooledArtist(cooldowns, item) {
  return isCooledArtistName(cooldowns, item && item.artist)
}

function readExternalSources() {
  try {
    const j = JSON.parse(fs.readFileSync(EXTERNAL_FILE, 'utf8'))
    return {
      listenbrainzUser: String(j && j.listenbrainzUser || '').trim(),
      listenbrainzToken: String(j && j.listenbrainzToken || '').trim(),
      lastfmApiKey: String(j && j.lastfmApiKey || '').trim(),
    }
  } catch {
    return { listenbrainzUser: '', listenbrainzToken: '', lastfmApiKey: '' }
  }
}
function publicExternalSources(s) {
  return {
    listenbrainzUser: s.listenbrainzUser || '',
    hasListenBrainzToken: Boolean(s.listenbrainzToken),
    hasLastFmKey: Boolean(s.lastfmApiKey),
  }
}
function externalItem(row, source, reason, i) {
  const key = trackKey(row.artist, row.title)
  return {
    id: source + ':' + (row.mbid || key),
    artist: row.artist,
    title: row.title,
    album: '', cover: '', preview: '',
    duration: Number(row.duration) || 0,
    source, online: true, via: source,
    reason,
    onlineScore: Math.max(0.15, 0.95 - i * 0.03),
  }
}
function lastTasteSeed(events) {
  const list = Array.isArray(events) ? events : []
  for (let i = list.length - 1; i >= 0; i--) {
    const e = list[i]
    if (!e || e.preview || e.technical) continue
    if (!e.artist || !e.title) continue
    if (e.type && !['finish', 'like', 'start'].includes(String(e.type))) continue
    return { artist: String(e.artist), title: String(e.title) }
  }
  return null
}
/** Внешние рекомендации для волны. Сбой/таймаут источника не ломает волну. */
async function externalWaveItems(events, { seedArtist = '', seedTitle = '', limit = 12 } = {}) {
  const sources = readExternalSources()
  const out = []
  const seedMode = Boolean(seedArtist && seedTitle)
  if (!seedMode && sources.listenbrainzUser) {
    const user = sources.listenbrainzUser
    const cache = readExternalCache()
    const key = 'lb:' + user.toLowerCase()
    let hit = cache.get(key)
    if (!hit || Date.now() - hit.at > EXTERNAL_CACHE_TTL) {
      try {
        const rows = await fetchListenBrainzCf(user, { limit: Math.max(12, limit) })
        hit = { at: Date.now(), rows }
        cache.set(key, hit)
      } catch { hit = hit || { at: 0, rows: [] } }
    }
    for (let i = 0; i < Math.min(hit.rows.length, limit); i++) {
      out.push(externalItem(hit.rows[i], 'listenbrainz', 'советуют похожие слушатели', i))
    }
  }
  if (sources.lastfmApiKey) {
    const seed = seedMode ? { artist: seedArtist, title: seedTitle } : lastTasteSeed(events)
    if (seed && seed.artist && seed.title) {
      const cache = readExternalCache()
      const key = 'lf:' + seed.artist.toLowerCase() + '|' + seed.title.toLowerCase()
      let hit = cache.get(key)
      if (!hit || Date.now() - hit.at > EXTERNAL_CACHE_TTL) {
        try {
          const rows = await fetchLastFmSimilar(sources.lastfmApiKey, seed.artist, seed.title, { limit: 20 })
          hit = { at: Date.now(), rows }
          cache.set(key, hit)
        } catch { hit = hit || { at: 0, rows: [] } }
      }
      for (let i = 0; i < Math.min(hit.rows.length, Math.max(8, limit)); i++) {
        out.push(externalItem(hit.rows[i], 'lastfm', 'похоже по слушателям Last.fm', out.length))
      }
    }
  }
  return out
}
function readExternalCache() {
  return (globalThis.__externalRecCache ||= new Map())
}
/** Фоновый скроббл в ListenBrainz: только finish/like, без превью и техсбоев. */
function scrobbleListenBrainz(b) {
  try {
    const type = String(b && b.type || '')
    if ((type !== 'finish' && type !== 'like') || b.preview || b.technical) return
    const sources = readExternalSources()
    if (!sources.listenbrainzToken || !b.artist || !b.title) return
    submitListenBrainzListen(sources.listenbrainzToken, b.artist, b.title, { ts: Number(b.ts) || Date.now(), album: b.album || undefined }).catch(() => {})
  } catch { /* скроббл не должен влиять на ответ /listen */ }
}

/**
 * Убрать треки, помеченные пользователем как сгенерированные ИИ.
 *
 * Вызывается только когда клиент прислал noAi=1: тумблер «скрывать ИИ» — это
 * выбор пользователя, а не постоянная политика. Ключ тот же, что у пометок
 * (tools/ai-marks.mjs), поэтому фильтр совпадает с бейджем на карточке.
 */
function filterAiMarked(list, noAi) {
  if (!noAi || !Array.isArray(list)) return list
  const marks = readAiMarks()
  const bad = aiKeySet(marks)
  const base = new Set((Array.isArray(marks) ? marks : []).map((m) => aiBaseKeyFromKey(aiKey(m))).filter(Boolean))
  return list.filter((t) => {
    if (bad.has(aiKey(t))) return false
    const bk = aiBaseKeyFromKey(aiKey(t))
    if (bk && base.has(bk)) return false
    return !isAiTagged({ genres: t.genres ?? t.genre, comment: t.comment, moods: t.moods })
  })
}

/** Флаг из запроса: клиент просит скрыть ИИ-треки. */
function wantsNoAi(url) { return url.searchParams.get('noAi') === '1' }

if (url.pathname === '/dislikes' && req.method === 'POST') {
  let raw = ''
  req.on('data', (c) => { raw += c; if (raw.length > 16384) req.destroy() })
  req.on('end', () => {
    try {
      const b = JSON.parse(raw || '{}')
      const scope = String(b.scope || '').trim().toLowerCase()
      if (scope === 'artist' && !String(b.artist || '').trim()) return json(res, 400, { error: 'no artist' })
      if (scope === 'lang' && !String(b.lang || '').trim()) return json(res, 400, { error: 'no lang' })
      if (scope !== 'artist' && scope !== 'lang' && !b.title) return json(res, 400, { error: 'no title' })
      const list = readDislikes().filter((x) => dislikeIdentity(x) !== dislikeIdentity(b))
      const entry = scope === 'artist'
        ? { artist: String(b.artist || '').trim(), scope: 'artist', at: Date.now() }
        : scope === 'lang'
          ? { lang: String(b.lang || '').trim().toLowerCase(), scope: 'lang', at: Date.now() }
          : { artist: b.artist || '', title: b.title || '', at: Date.now() }
      list.unshift(entry)
      writeDislikes(list)
      return json(res, 200, { ok: true, total: list.length })
    } catch (e) { return json(res, 400, { error: String(e.message || e).slice(0, 120) }) }
  })
  return
}

if (url.pathname === '/dislikes' && req.method === 'DELETE') {
  let raw = ''
  req.on('data', (c) => { raw += c; if (raw.length > 16384) req.destroy() })
  req.on('end', () => {
    try {
      const b = JSON.parse(raw || '{}')
      const scope = String(b.scope || '').trim().toLowerCase()
      if (scope !== 'artist' && scope !== 'lang' && !b.title) return json(res, 400, { error: 'no title' })
      const key = dislikeIdentity(b)
      const list = readDislikes().filter((x) => dislikeIdentity(x) !== key)
      writeDislikes(list)
      return json(res, 200, { ok: true, count: list.length })
    } catch (e) { return json(res, 400, { error: String(e.message || e).slice(0, 120) }) }
  })
  return
}

if (url.pathname === '/dislikes') {
  return json(res, 200, { results: readDislikes() })
}

// «Не сейчас на 30 дней»: мягкий snooze трека или артиста.
if (url.pathname === '/snoozes' && (req.method === 'POST' || req.method === 'DELETE')) {
  let raw = ''
  req.on('data', (c) => { raw += c; if (raw.length > 16384) req.destroy() })
  req.on('end', () => {
    try {
      const b = JSON.parse(raw || '{}')
      const artist = String(b.artist || '').trim()
      const title = String(b.title || '').trim()
      const artistScope = b.artistScope === true || b.artistScope === '1' || b.scope === 'artist'
      if (!artist) return json(res, 400, { error: 'no artist' })
      if (!artistScope && !title) return json(res, 400, { error: 'no title' })
      let list = readJsonList(SNOOZE_FILE)
      if (req.method === 'POST') list = addSnooze(list, { artist, title, artistScope }, Date.now(), Number(b.days) || undefined)
      else list = removeSnooze(list, { artist, title, artistScope })
      writeSnoozes(list)
      const active = readSnoozes()
      return json(res, 200, { ok: true, results: active, total: active.length })
    } catch (e) { return json(res, 400, { error: String(e.message || e).slice(0, 120) }) }
  })
  return
}
if (url.pathname === '/snoozes') {
  return json(res, 200, { results: readSnoozes() })
}

// «Реже / чаще этот артист» — мягкая добавка к оценке волны.
if (url.pathname === '/wave/tune' && req.method === 'POST') {
  let raw = ''
  req.on('data', (c) => { raw += c; if (raw.length > 16384) req.destroy() })
  req.on('end', () => {
    try {
      const b = JSON.parse(raw || '{}')
      const artist = String(b.artist || '').trim()
      const action = String(b.action || '').trim().toLowerCase()
      if (!artist) return json(res, 400, { error: 'no artist' })
      if (!['less', 'more', 'clear'].includes(action)) return json(res, 400, { error: 'action: less|more|clear' })
      const list = setArtistTuning(readArtistTuning(), { artist, action, now: Date.now() })
      writeArtistTuning(list)
      return json(res, 200, { ok: true, results: list })
    } catch (e) { return json(res, 400, { error: String(e.message || e).slice(0, 120) }) }
  })
  return
}
if (url.pathname === '/wave/tune') {
  return json(res, 200, { results: readArtistTuning() })
}

// Внешние источники: ListenBrainz и Last.fm. Секреты никогда не отдаём в GET.
if (url.pathname === '/external-sources' && req.method === 'POST') {
  let raw = ''
  req.on('data', (c) => { raw += c; if (raw.length > 16384) req.destroy() })
  req.on('end', () => {
    try {
      const b = JSON.parse(raw || '{}')
      const cur = readExternalSources()
      const next = { ...cur }
      for (const key of ['listenbrainzUser', 'listenbrainzToken', 'lastfmApiKey']) {
        if (typeof b[key] === 'string') next[key] = b[key].trim()
        else if (b[key] === null) next[key] = ''
      }
      writeJsonAtomic(EXTERNAL_FILE, next)
      readExternalCache().clear()
      return json(res, 200, { ok: true, ...publicExternalSources(next) })
    } catch (e) { return json(res, 400, { error: String(e.message || e).slice(0, 120) }) }
  })
  return
}
if (url.pathname === '/external-sources') {
  return json(res, 200, publicExternalSources(readExternalSources()))
}

// Пометки ИИ: GET — список и готовые ключи, POST — пометить, DELETE — снять.
if (url.pathname === '/ai-marks' && req.method === 'POST') {
  let raw = ''
  req.on('data', (c) => { raw += c; if (raw.length > 16384) req.destroy() })
  req.on('end', () => {
    try {
      const b = JSON.parse(raw || '{}')
      if (!b.title) return json(res, 400, { error: 'no title' })
      const list = addAiMark(readAiMarks(), b)
      writeAiMarks(list)
      return json(res, 200, { ok: true, total: list.length })
    } catch (e) { return json(res, 400, { error: String(e.message || e).slice(0, 120) }) }
  })
  return
}

if (url.pathname === '/ai-marks' && req.method === 'DELETE') {
  let raw = ''
  req.on('data', (c) => { raw += c; if (raw.length > 16384) req.destroy() })
  req.on('end', () => {
    try {
      const b = JSON.parse(raw || '{}')
      if (!b.title) return json(res, 400, { error: 'no title' })
      const list = removeAiMark(readAiMarks(), b)
      writeAiMarks(list)
      return json(res, 200, { ok: true, total: list.length })
    } catch (e) { return json(res, 400, { error: String(e.message || e).slice(0, 120) }) }
  })
  return
}

if (url.pathname === '/ai-marks') {
  const list = readAiMarks()
  return json(res, 200, { results: list, keys: [...aiKeySet(list)], total: list.length })
}

const SEARCH_HIST = path.join(path.dirname(FEATURES), 'searches.json')
/**
 * Чтение JSON-списка. Битый файл — не «пустой список», а видимая ошибка.
 *
 * Молчаливый `catch { return [] }` означал, что обрезанный файл стирал историю
 * без следа: приложение показывало пустую историю, и причину не найти.
 * Отсутствие файла — норма (первый запуск), это не ошибка.
 */
function readJsonList(file) {
  const cache = (globalThis.__jsonListCache ||= new Map())
  let stamp = 'missing'
  try {
    const st = fs.statSync(file)
    stamp = `${st.mtimeMs}:${st.size}`
    const hit = cache.get(file)
    if (hit && hit.stamp === stamp) return hit.value
    const value = JSON.parse(fs.readFileSync(file, 'utf8'))
    cache.set(file, { stamp, value })
    return value
  } catch (e) {
    if (e && e.code !== 'ENOENT') {
      console.error('json read ' + path.basename(file) + ': ' + String((e && e.message) || e) + ' — начинаю с пустого списка')
    }
    return []
  }
}
function readSearches() { return readJsonList(SEARCH_HIST) }
function writeSearches(list) { writeJsonAtomic(SEARCH_HIST, list.slice(0, 20)) }

if (url.pathname === '/searches' && req.method === 'POST') {
  let raw = ''
  req.on('data', (c) => { raw += c; if (raw.length > 8192) req.destroy() })
  req.on('end', () => {
    try {
      const b = JSON.parse(raw || '{}')
      const q = String(b.q || '').trim()
      if (!q) return json(res, 400, { error: 'empty' })
      const list = readSearches().filter((x) => String(x).toLowerCase() !== q.toLowerCase())
      list.unshift(q)
      writeSearches(list)
      return json(res, 200, { ok: true })
    } catch (e) { return json(res, 400, { error: String(e.message || e).slice(0, 120) }) }
  })
  return
}

if (url.pathname === '/searches') {
  return json(res, 200, { results: readSearches() })
}

const HISTORY_FILE = path.join(path.dirname(FEATURES), 'history.json')
function readHistory() { return readJsonList(HISTORY_FILE) }
function writeHistory(list) { writeJsonAtomic(HISTORY_FILE, list.slice(0, 200)) }

if (url.pathname === '/history' && req.method === 'POST') {
  let raw = ''
  req.on('data', (c) => { raw += c; if (raw.length > 64 * 1024) req.destroy() })
  req.on('end', () => {
    try {
      const b = JSON.parse(raw || '{}')
      if (!b.title) return json(res, 400, { error: 'no title' })
      if (b.ytId != null && (typeof b.ytId !== 'string' || !/^[A-Za-z0-9_-]{11}$/.test(b.ytId))) return json(res, 400, {error:'invalid ytId'})
      const identity = x => x.ytId ? 'video:' + x.ytId : (String(x.artist || '') + '|' + String(x.title)).toLowerCase()
      const nk = identity(b)
      const list = readHistory().filter(x => identity(x) !== nk)
      // scUrl обязателен: без него SoundCloud-трек из истории нечем воспроизвести,
      // и он уезжает в поиск по YouTube — часто мимо.
      list.unshift({ artist: b.artist || '', title: b.title || '', cover: b.cover || '', songId: b.songId || '', ymId: b.ymId || '', source: b.source || '', scUrl: b.scUrl || '',
        preview: typeof b.preview === 'string' && /^https?:\/\//i.test(b.preview) ? b.preview : '',
        ytId: b.ytId || undefined, duration: Number.isFinite(b.duration) && b.duration > 0 ? b.duration : undefined, at: Date.now() })
      writeHistory(list)
      return json(res, 200, { ok: true })
    } catch (e) { return json(res, 400, { error: String(e.message || e).slice(0, 120) }) }
  })
  return
}


// --- вкус: события прослушивания, профиль и микс (алгоритм в tools/rank.mjs) ---
const LISTEN_FILE = path.join(path.dirname(FEATURES), 'listen.json')
/**
 * Идентификатор станции из события: kind:payload, как в /stations.
 * Ограничение длины — не косметика: журнал пишется на диск и уходит в
 * профиль, поэтому произвольную строку от клиента туда пускать нельзя.
 */
function stationIdOf(v) {
  const s = String(v == null ? '' : v).trim().slice(0, 120)
  return /^[a-z]{3,12}:.+$/i.test(s) ? s : ''
}
const listenStore = createListenStore(LISTEN_FILE)
const waveStore = createWaveStore(path.join(path.dirname(FEATURES), 'wave-policy.json'))

/**
 * Темп треков каталога из кэша `data/tempo.json`.
 *
 * Кэш читается лениво и живёт до перезапуска: файл на 4731 запись, и
 * перечитывать его на каждый запрос волны незачем. Пересчёт — отдельным
 * проходом `node tools/tempo-scan.mjs`, в запросе этого делать нельзя
 * (один трек — это скачивание превью плюс декодирование).
 */
const TEMPO_BOX = (globalThis.__tempoBox ||= { at: 0, map: null })
function tempoMap() {
  const now = Date.now()
  if (TEMPO_BOX.map && now - TEMPO_BOX.at < 10 * 60 * 1000) return TEMPO_BOX.map
  const cache = readTempoCache()
  const map = new Map()
  for (const [key, t] of Object.entries(cache.tracks || {})) {
    if (!t || !(t.bpm > 0)) continue
    const k = String(key)
    // Новый ключ — trackKey(artist, title): он переносим между установками,
    // и именно по нему теперь ищет rankCatalog. Старый `cat:<id>` читаем
    // тоже: он ещё лежит у тех, кто обновляется, а пересчёт — 8 минут.
    if (k.startsWith('cat:')) {
      const num = Number(k.slice(4))
      if (Number.isFinite(num)) map.set(num, t.bpm)
    } else if (k.includes('|')) {
      map.set(k, t.bpm)
    }
  }
  TEMPO_BOX.map = map
  TEMPO_BOX.at = now
  return map
}
const readListen = () => listenStore.read()
/** История с весом старой части относительно последнего онбординга. */
function rankingEventsFor(events, now = Date.now()) {
  const prof = readProfile(path.join(DATA_DIR, 'taste-onboarding.json'))
  return onboardingWeightedEvents(events, prof?.ts ? prof.ts * 1000 : 0, now)
}
const writeListen = (state) => listenStore.write(state)

// Сигналы вкуса из Яндекса (история, любимые артисты/альбомы, дизлайки)
// храним отдельно от журнала Mango: они не должны попадать в сессию,
// скип-фильтры и статистику прослушиваний.
const YANDEX_TASTE_FILE = path.join(path.dirname(FEATURES), 'yandex-taste.json')
function readYandexTasteEvents() {
  try { return buildYandexTasteEvents(readYandexTaste(YANDEX_TASTE_FILE)) } catch { return [] }
}
function yandexTasteStatus() {
  const state = readYandexTaste(YANDEX_TASTE_FILE)
  const auth = ymAuthState()
  return {
    authed: !!ymToken(),
    state: auth.state,
    imported: state.fetchedAt > 0,
    fetchedAt: state.fetchedAt,
    counts: yandexTasteStats(state),
    events: buildYandexTasteEvents(state).length,
  }
}

if (url.pathname === '/yandex-taste' && req.method === 'GET') {
  return json(res, 200, yandexTasteStatus())
}

if (url.pathname === '/yandex-taste/import' && req.method === 'POST') {
  try {
    if (!ymToken()) return json(res, 400, { error: 'Войди в Яндекс Музыку' })
    const state = await fetchYandexTaste({ token: ymToken(), onResponse: ymAuthCheck })
    writeYandexTaste(state, YANDEX_TASTE_FILE)
    return json(res, 200, { ok: true, ...yandexTasteStatus() })
  } catch (e) {
    return json(res, 400, { error: String((e && e.message) || e).slice(0, 240) })
  }
}

if (url.pathname === '/yandex-taste/clear' && req.method === 'POST') {
  try {
    writeYandexTaste(emptyYandexTaste(), YANDEX_TASTE_FILE)
    return json(res, 200, { ok: true, ...yandexTasteStatus() })
  } catch (e) {
    return json(res, 500, { error: 'Не удалось очистить импорт' })
  }
}

if (url.pathname === '/taste') {
  const hist = readHistory()
  const counts = new Map()
  for (const h of hist) { const a = String(h.artist || '').split(',')[0].trim(); if (a) counts.set(a, (counts.get(a) || 0) + 1) }
  const artists = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([name, count]) => ({ name, count }))
  const taste = currentPlaylistTaste(getCatalog())
  const playlist = taste && {lists:taste.lists, total:taste.total, matched:taste.matched, artists:taste.artists}
  return json(res, 200, { plays: hist.length, artists, playlist, wave: waveQuality(readListen().events),
    tracks: hist.slice(0, 5).map((h) => ({ artist: h.artist, title: h.title })) })
}

if (url.pathname === '/listen' && req.method === 'POST') {
  let raw = ''
  let over = false
  req.on('data', (c) => {
    if (over) return
    raw += c
    if (raw.length > 64 * 1024) { over = true; raw = ''; json(res, 413, { error: 'слишком большое тело' }) }
  })
  req.on('end', () => {
    if (over) return
    try {
      const b = JSON.parse(raw || '{}')
      const type = String(b.type || '')
      if (!LISTEN_TYPES.has(type)) return json(res, 400, { error: 'type', allowed: [...LISTEN_TYPES] })
      const state = readListen()
      const ev = buildListenEvent(b, { stationIdOf })
      state.events.push(ev)
      const n = writeListen(state)
      if (n == null) return json(res, 500, { error: 'не удалось записать историю прослушиваний' })
      try { waveStore.attributeEvent(ev) } catch (e) { console.error('wave-policy:', String((e && e.message) || e)) }
      scrobbleListenBrainz(ev)
      // Локальный трек без вектора — досчитываем в фоне, ответ не ждём.
      if (b.songId) warmLibraryVector(b.songId, b.artist, b.title).catch(() => {})
      // Трек не из библиотеки (волна/каталог/YouTube): songId нет, а сигнал нужен.
      // Вектор достаём по artist+title и кладём в тот же кэш — иначе лайк терялся.
      else if (b.artist && b.title && !/^cat:\d+$/.test(String(b.key || ''))) {
        warmTrackVector(b.artist, b.title).catch(() => {})
      }
      return json(res, 200, { ok: true, events: n })
    } catch (e) {
      return json(res, 400, { error: String(e.message || e).slice(0, 120) })
    }
  })
  return
}

if (url.pathname === '/taste/profile') {
  const { events } = readListen()
  return json(res, 200, tasteProfile(events, Date.now()))
}

// --- резолв songId по локальной библиотеке Navidrome (кэш 10 минут) ---
// Нужен, чтобы карточка микса играла локальный файл, а не качалась заново.
const ND = process.env.NAVI_BASE || 'http://127.0.0.1:4533/rest'
const NDQ = C.navidrome.query
const ND_TTL = 10 * 60 * 1000
// На globalThis: TTL 10 минут иначе не работает вовсе — каждый запрос начинал
// с пустого кэша и заново обходил весь Navidrome. См. CONSTRAINTS.md.
const ndCache = (globalThis.__ndCache ||= { at: 0, map: null, pending: null })
// Переиспользуем индекс только для полного снимка: в частичном не видны дубликаты.
const waveRecordings = new WeakMap()
// индекс по названию: в Navidrome часто только основной исполнитель, а в features — фиты
const ndTitle = (globalThis.__ndTitle ||= new Map())

function ndCall(qs) {
  return fetch(ND + qs + (qs.includes('?') ? '&' : '?') + NDQ, { signal: AbortSignal.timeout(8000) }).then((r) => r.json())
}

function waveRecordingBuckets(songs) {
  if (!songs) return null
  let index = waveRecordings.get(songs)
  if (index) return index
  index = new Map()
  for (const song of songs) {
    const key = waveRecordingKey(song)
    if (!key || !normalizeSongId(song.id)) continue
    const bucket = index.get(key)
    if (bucket) bucket.push(song)
    else index.set(key, [song])
  }
  waveRecordings.set(songs, index)
  return index
}

async function fetchNavidromeSongs() {
  const badLocal = new Set()
  const albums = []
  let complete = false
  for (let offset = 0; offset < 4000; offset += 500) {
    const r = await ndCall('/getAlbumList2?type=alphabeticalByName&size=500&offset=' + offset)
    if (!r['subsonic-response']?.albumList2) break
    const list = ((r['subsonic-response'] || {}).albumList2 || {}).album || []
    albums.push(...list)
    if (list.length < 500) { complete = true; break }
  }
  const songs = []
  for (let i = 0; i < albums.length; i += 8) {
    const res = await Promise.all(albums.slice(i, i + 8).map((a) =>
      ndCall('/getAlbum?id=' + encodeURIComponent(a.id)).catch(() => ({}))))
    for (const j of res) {
      const list = ((j['subsonic-response'] || {}).album || {}).song || []
      if (!j['subsonic-response']?.album) complete = false
      for (const s of list) {
        if (s.size === 0 && s.id) badLocal.add(s.id)
        songs.push({ id: s.id, path: s.path, artist: s.artist || '', title: s.title || '', duration: s.duration, coverArt: s.coverArt || '', size: s.size })
      }
    }
  }
  const map = buildSongIdMap(songs)
  ndCache.badLocal = badLocal
  ndCache.songs = complete ? songs : undefined
  ndTitle.clear()
  for (const s of songs) {
    if (s.size === 0) continue
    const t = normStr(s.title)
    if (t && !ndTitle.has(t)) ndTitle.set(t, s)
  }
  return map
}

// null при недоступном Navidrome: /mix тогда отдаёт элементы без songId
async function navidromeSongMap(waitMs = 6000) {
  const now = Date.now()
  if (ndCache.map && now - ndCache.at < ND_TTL) return ndCache.map
  // Сеть не отменяем при коротком ожидании: запрос догружает карту в фоне,
  // а /wave и /mix успевают отдать каталог, не блокируясь до 6 с.
  if (!ndCache.pending) {
    ndCache.pending = fetchNavidromeSongs()
      .then((map) => {
        if (map) { ndCache.at = Date.now(); ndCache.map = map }
        else { ndCache.songs = undefined; ndCache.at = Date.now() - ND_TTL + 60000 }
        return map || ndCache.map
      })
      .catch(() => {
        ndCache.songs = undefined
        ndCache.at = Date.now() - ND_TTL + 60000
        return ndCache.map
      })
      .finally(() => { ndCache.pending = null })
  }
  if (!(waitMs > 0)) return ndCache.map
  const timeout = new Promise((resolve) => {
    const t = setTimeout(() => resolve(ndCache.map || null), waitMs)
    if (t.unref) t.unref()
  })
  const t0 = Date.now()
  return Promise.race([ndCache.pending, timeout]).finally(() => {
    globalThis.__perf?.record('navidrome-wait', Date.now() - t0)
  })
}

// --- локальные станции: k-means по 28 мерам звука, без Яндекса ---
const STATIONS_TTL = 10 * 60 * 1000
const stationsCache = (globalThis.__stationsCache ||= { at: 0, localList: null, clusters: null, pending: null })
const catalogShelvesCache = (globalThis.__catalogShelvesCache ||= { at: 0, db: null, tracks: 0, list: [] })
const STATION_NAMES = ['Ночное', 'Спокойное', 'Медленное', 'Разное', 'Танцевальное', 'Энергичное', 'Быстрое', 'Тяжёлое']

function ndCoverUrl(coverArt) {
  if (!coverArt) return ''
  return ND + '/getCoverArt?size=300&id=' + encodeURIComponent(coverArt) + '&' + NDQ
}

// энергия центроида: среднее по 16 mel-полосам
function energyOf(center) {
  let s = 0
  for (let i = 0; i < 16; i++) s += center[i] || 0
  return s / 16
}

function cosV(a, b) {
  let d = 0, na = 0, nb = 0
  const n = Math.min(a.length, b.length)
  for (let i = 0; i < n; i++) { d += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i] }
  return d / Math.sqrt(na * nb || 1)
}

// один трек из features.json -> элемент /wave и /station (songId и обложка из Navidrome-карты)
/**
 * songId файла в Navidrome по artist+title — по живому индексу, а не по кэшу.
 *
 * Ключ в library-vectors.json — это songId на момент эмбеддинга, и он НЕ
 * переносим: Navidrome выдаёт новый id при пересканировании библиотеки
 * (замер: 151 ключ кэша, 0 совпадений с текущей базой). Пока songId брался
 * из ключа, волна не подмешивала ни одного локального трека, и всё играло
 * 30-секундными превью вместо файлов с диска.
 *
 * Фолбэк по названию нужен потому, что Navidrome хранит только основного
 * исполнителя, а в каталоге бывает «A, B feat. C».
 */
function navSongIdOf(artist, title, map) {
  if (!map || !map.size) return ''
  const hit = map.get(trackKey(artist, title))
  if (hit) return (hit && hit.songId) || normalizeSongId(hit) || ''
  const cand = ndTitle.get(normStr(title))
  if (!cand) return ''
  const a1 = normStr(String(cand.artist || '').split(',')[0])
  const a2 = normStr(String(artist || '').split(',')[0])
  if (!a1 || a1 !== a2) return ''
  return normalizeSongId(cand.id) || ''
}
function localItem(row, map) {
  let hit = map && map.size ? map.get(trackKey(row.artist, row.title)) : null
  // фолбэк: то же название и тот же первый исполнитель (Navidrome хранит только основного)
  if (!hit) {
    const cand = ndTitle.get(normStr(row.title))
    const a1 = normStr(String(cand ? cand.artist : '').split(',')[0])
    const a2 = normStr(String(row.artist || '').split(',')[0])
    if (cand && a1 && a1 === a2) hit = { songId: normalizeSongId(cand.id), cover: cand.coverArt || '' }
  }
  // An explicit Navidrome ID identifies the recording; title matches can collide.
  const songId = normalizeSongId(row && row.songId) || (hit && hit.songId) || ''
  const item = {
    id: songId || 'local:' + encodeURIComponent(trackKey(row.artist, row.title)),
    artist: row.artist || '',
    title: row.title || '',
    source: 'local',
  }
  if (songId) item.songId = songId
  const cover = ndCoverUrl(hit && hit.songId === songId && hit.cover)
  if (cover) item.cover = cover
  else {
    // Локальный трек без обложки в Navidrome: берём её из каталога по artist+title.
    const cat = findByKey(getCatalog(), row.artist, row.title)
    if (cat && cat.cover_url) item.cover = cat.cover_url
  }
  return item
}

function catalogWaveRow(catalog, id, reason, kind) {
  const n = Number(id)
  if (!catalog || !Number.isFinite(n)) return null
  try {
    const row = catalog.prepare('SELECT id, artist, title, album, cover_url, duration, preview_url, genre FROM tracks WHERE id = ?').get(n)
    if (!row || !row.artist || !row.title) return null
    return {
      id: 'cat:' + row.id,
      title: row.title,
      artist: row.artist,
      album: row.album || '',
      cover: row.cover_url || '',
      preview: row.preview_url || '',
      duration: Number(row.duration) || 0,
      genre: row.genre || '',
      source: 'catalog',
      reason,
      personal: true,
      personalKind: kind,
    }
  } catch { return null }
}

/**
 * Личные треки для волны: скачанное (локальные файлы), лайкнутое и всё,
 * что лежит в плейлистах человека. Это не затравки «похожих», а сами записи,
 * которые должны возвращаться в очередь.
 */
function personalWaveCandidates({ navMap = null, catalog = null, events = [], salt = 0 } = {}) {
  const historyByKey = new Map()
  for (const h of readHistory()) {
    if (!h || !h.artist || !h.title) continue
    const k = trackKey(h.artist, h.title)
    const prev = historyByKey.get(k)
    if (!prev || (Number(h.at) || 0) >= (Number(prev.at) || 0)) historyByKey.set(k, h)
  }
  const localFor = (artist, title, meta) => {
    if (!navMap || !navMap.size) return null
    const item = localItem({ artist, title }, navMap)
    if (!item || !item.songId) return null
    return { ...item, ...meta, personal: true, source: 'local' }
  }
  const meta = { reason: 'ты скачал', personalKind: 'download' }
  const downloads = []
  const seenDl = new Set()
  for (const d of [...readDownloads()].sort((a, b) => (Number(b.ts) || 0) - (Number(a.ts) || 0))) {
    const k = trackKey(d.artist, d.title)
    if (seenDl.has(k)) continue
    seenDl.add(k)
    const item = localFor(d.artist, d.title, meta)
    if (item) downloads.push(item)
  }

  const likes = []
  const seenLikes = new Set()
  const likeEvents = (events || [])
    .filter((e) => e && e.type === 'like' && !e.preview && !e.technical && e.artist && e.title)
    .sort((a, b) => (Number(b.ts) || 0) - (Number(a.ts) || 0))
  for (const e of likeEvents) {
    const k = trackKey(e.artist, e.title)
    if (seenLikes.has(k)) continue
    seenLikes.add(k)
    const likeMeta = { reason: 'ты лайкнул', personalKind: 'like' }
    const local = localFor(e.artist, e.title, likeMeta)
    if (local) { likes.push(local); continue }
    const h = historyByKey.get(k)
    if (h && h.scUrl) {
      const rawKey = String(e.key || '')
      const id = /^sc:\d+$/.test(rawKey) ? rawKey : ('sc:like:' + encodeURIComponent(k).slice(0, 80))
      likes.push({
        id, url: String(h.scUrl), title: e.title || h.title, artist: e.artist || h.artist,
        album: h.album || '', cover: h.cover || '', duration: Number(h.duration) || Number(e.dur) || 0,
        source: 'soundcloud', online: true, personal: true, personalKind: 'like', reason: 'ты лайкнул',
      })
      continue
    }
    const ymMatch = String(e.key || '').match(/^ym:(\d+)(?::(\d+))?$/)
    const ymId = ymMatch ? ymMatch[1] : (/^\d+$/.test(String(h && h.ymId || '')) ? String(h.ymId) : (/^\d+$/.test(String(e.ymId || '')) ? String(e.ymId) : ''))
    if (ymId) {
      likes.push({
        id: 'ym:' + ymId + ':' + (ymMatch && ymMatch[2] ? ymMatch[2] : ''),
        title: e.title || (h && h.title) || '', artist: e.artist || (h && h.artist) || '',
        album: (h && h.album) || '', cover: (h && h.cover) || '',
        duration: Number(h && h.duration) || Number(e.dur) || 0,
        source: 'yandex', online: true, personal: true, personalKind: 'like', reason: 'ты лайкнул',
      })
      continue
    }
    const catId = e.catalogId || (/^cat:\d+$/.test(String(e.key || '')) ? String(e.key).slice(4) : null)
    const catItem = catalogWaveRow(catalog, catId, 'ты лайкнул', 'like')
    if (catItem) likes.push(catItem)
  }

  // Плейлисты: по одному треку из каждого по кругу, чтобы длинный «муз»
  // не вытеснял остальные добавленные. Берём только плейлисты, которые
  // пользователь сам добавил в приложении (`auto` — скрытые авто-плейлисты
  // Яндекса для вкуса, их содержимое в личную волну не тащим). Внутри
  // плейлиста порядок вращается от соли запроса.
  const perPlaylist = []
  for (const pl of listCatalogPlaylists()) {
    if (!pl || pl.auto) continue
    const rows = []
    const playlistName = String(pl && (pl.name || pl.title) || 'Яндекс')
    for (const t of (pl && pl.tracks) || []) {
      if (!t || !t.artist || !t.title) continue
      const reason = 'из плейлиста «' + playlistName + '»'
      const local = localFor(t.artist, t.title, { reason, personalKind: 'playlist' })
      if (local) { rows.push(local); continue }
      const m = String(t.id || '').match(/^ym:(\d+)(?::\d*)?$/)
      if (!m) continue
      rows.push({
        id: 'ym:' + m[1] + ':', title: t.title, artist: t.artist, album: t.album || '',
        cover: t.cover || '', duration: Number(t.duration) || 0,
        source: 'yandex', online: true, personal: true, personalKind: 'playlist', reason,
      })
    }
    if (rows.length) perPlaylist.push(orderPersonal(rows, salt))
  }
  const playlists = []
  const maxLen = perPlaylist.reduce((m, a) => Math.max(m, a.length), 0)
  for (let i = 0; i < maxLen; i += 1) {
    for (const rows of perPlaylist) if (rows[i]) playlists.push(rows[i])
  }
  return { downloads: orderPersonal(downloads, salt), likes: orderPersonal(likes, salt), playlists }
}

// строки features без дублей и в стабильном порядке: k-means не зависит от порядка файла
function featureRows() {
  const all = readFeatures()
  const seen = new Set()
  const rows = []
  for (const [key, x] of Object.entries(all)) {
    if (!x || !Array.isArray(x.v) || !x.v.length) continue
    const nk = trackKey(x.artist, x.title)
    if (seen.has(nk)) continue
    seen.add(nk)
    rows.push({ key, artist: x.artist || '', title: x.title || '', file: x.file || '', v: x.v })
  }
  rows.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
  return rows
}

// детерминированный ГПСЧ: станции не должны прыгать между перезапусками
function seedRng(seed) {
  let s = (seed >>> 0) || 1
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296 }
}

// k-means по косинусу: k=8, 10 итераций, seed=42, k-means++ на seeded rng
function kmeansRows(rows, k = 8, iters = 10, seed = 42) {
  const n = rows.length
  if (!n) return []
  const kk = Math.max(1, Math.min(k, n))
  const rnd = seedRng(seed)
  const centers = [rows[Math.floor(rnd() * n)].v.slice()]
  while (centers.length < kk) {
    const d = rows.map((r) => centers.reduce((m, c) => Math.max(m, cosV(c, r.v)), 0))
    let sum = 0
    for (const x of d) sum += x * x
    if (!(sum > 1e-12)) { centers.push(rows[Math.floor(rnd() * n)].v.slice()); continue }
    let t = rnd() * sum
    let idx = n - 1
    for (let i = 0; i < n; i++) { t -= d[i] * d[i]; if (t <= 0) { idx = i; break } }
    centers.push(rows[idx].v.slice())
  }
  const assign = new Array(n).fill(0)
  for (let it = 0; it < iters; it++) {
    for (let i = 0; i < n; i++) {
      let best = 0, bc = -Infinity
      for (let c = 0; c < centers.length; c++) { const s = cosV(rows[i].v, centers[c]); if (s > bc) { bc = s; best = c } }
      assign[i] = best
    }
    const sums = centers.map((c) => new Array(c.length).fill(0))
    const cnt = new Array(centers.length).fill(0)
    for (let i = 0; i < n; i++) {
      const c = assign[i]
      cnt[c]++
      for (let j = 0; j < sums[c].length; j++) sums[c][j] += rows[i].v[j] || 0
    }
    for (let c = 0; c < centers.length; c++) if (cnt[c]) centers[c] = sums[c].map((x) => x / cnt[c])
  }
  const clusters = []
  for (let c = 0; c < centers.length; c++) {
    const members = rows.filter((r, i) => assign[i] === c)
    if (members.length) clusters.push({ center: centers[c], members })
  }
  // порядок станций = темп центроида, затем энергия: id local:N стабилен
  clusters.sort((a, b) => (a.center[24] || 0) - (b.center[24] || 0) || energyOf(a.center) - energyOf(b.center))
  return clusters
}

// имя станции по центроиду: интенсивность (темп + энергия) -> лестница названий
function nameClusters(clusters) {
  const tempo = clusters.map((c) => c.center[24] || 0)
  const energy = clusters.map((c) => energyOf(c.center))
  const norm = (vals) => {
    const lo = Math.min(...vals), hi = Math.max(...vals)
    return (x) => (hi - lo > 1e-9 ? (x - lo) / (hi - lo) : 0.5)
  }
  const tn = norm(tempo)
  const en = norm(energy)
  const scored = clusters.map((c, i) => ({ i, score: 0.65 * tn(tempo[i]) + 0.35 * en(energy[i]) }))
  scored.sort((a, b) => a.score - b.score || a.i - b.i)
  const n = scored.length
  const names = new Array(n)
  scored.forEach((s, rank) => {
    const idx = n <= 1 ? 3 : Math.round((rank * (STATION_NAMES.length - 1)) / (n - 1))
    names[s.i] = STATION_NAMES[idx]
  })
  return names
}

// Занятия: ручные пресеты над жанрами каталога. Это не ML — набор жанров виден глазами
// и правится в одном месте. Жанры, которых нет в каталоге, отсеиваются при сборке.

// Спецификация станций живёт в tools/stations-spec.mjs: её читает и сервер,
// и стенд station-eval.mjs. Копия здесь разошлась бы с замером молча.

// Жанровые станции: реальные жанры каталога с обложкой первого попавшегося трека.
function catalogGenreStations() {
  const db = getCatalog()
  if (!db) return []
  try {
    const rows = db.prepare(
      'SELECT genre, COUNT(*) AS n, (SELECT cover_url FROM tracks t2 WHERE t2.genre = t.genre AND t2.cover_url <> \'\' LIMIT 1) AS cover FROM tracks t WHERE genre IS NOT NULL AND genre <> \'\' GROUP BY genre HAVING COUNT(*) >= 20 ORDER BY COUNT(*) DESC LIMIT 14',
    ).all()
    return rows.map((r) => ({
      id: 'genre:' + r.genre,
      name: r.genre,
      kind: 'genre',
      cover: r.cover || '',
      image: r.cover || '',
      count: Number(r.n),
    }))
  } catch (e) {
    console.error('genre stations:', String((e && e.message) || e))
    return []
  }
}

// Станции занятий: только те жанры, что реально есть в каталоге.
function activityStations() {
  const db = getCatalog()
  if (!db) return []
  try {
    const have = new Set(
      db.prepare("SELECT DISTINCT genre FROM tracks WHERE genre IS NOT NULL AND genre <> ''")
        .all()
        .map((r) => String(r.genre).toLowerCase()),
    )
    const out = []
    for (const a of ACTIVITIES) {
      if (a.yearFrom) {
        const row = db.prepare('SELECT COUNT(*) AS n, MAX(cover_url) AS cover FROM tracks WHERE release_year BETWEEN ? AND ?').get(a.yearFrom, a.yearTo)
        if (row.n) out.push({ ...a, id: 'activity:' + a.name, kind: 'activity', count: row.n, cover: row.cover || '', image: row.cover || '' })
        continue
      }
      const genres = a.genres.filter((g) => have.has(g.toLowerCase()))
      if (!genres.length) continue
      const cover = db.prepare(
        'SELECT cover_url FROM tracks WHERE cover_url <> \'\' AND (' + genres.map(() => 'LOWER(genre) = ?').join(' OR ') + ') LIMIT 1',
      ).get(...genres.map((g) => g.toLowerCase()))
      out.push({
        id: 'activity:' + a.name,
        name: a.name,
        kind: 'activity',
        // Направление оси энергии: по нему станция отбирает, если жанров мало.
        axis: a.axis || null,
        skip: Number(a.skip) || 0,
        core: a.core || null,
        tempo: Number(a.tempo) || 0,
        genres,
        cover: (cover && cover.cover_url) || '',
        image: (cover && cover.cover_url) || '',
        count: 0,
      })
    }
    return out
  } catch (e) {
    console.error('activity stations:', String((e && e.message) || e))
    return []
  }
}

// Языковые станции: отдельная полка, а не жёсткий фильтр волны.
//
// Бриф (дока №8): 33% россиян предпочитают русский, 49% — всё равно. Языковой
// буст в волне упирается в потолок 0.02 и долю не создаёт, поэтому «хочу русское»
// честнее выразить станцией, чем множителем. Считаем только языки, которых в
// каталоге хватает на полную выдачу: на 20 треков нужно минимум 40.
const LANG_STATIONS = [
  { lang: 'ru', name: 'Русское' },
  { lang: 'en', name: 'Английское' },
]
const LANG_STATION_MIN = 40

function languageStations() {
  const db = getCatalog()
  if (!db) return []
  try {
    const rows = db.prepare("SELECT artist, title, cover_url FROM tracks").all()
    const counts = new Map()
    const covers = new Map()
    for (const r of rows) {
      const l = trackLang(r.artist, r.title)
      if (!l) continue
      counts.set(l, (counts.get(l) || 0) + 1)
      if (r.cover_url && !covers.get(l)) covers.set(l, r.cover_url)
    }
    const out = []
    for (const st of LANG_STATIONS) {
      const n = counts.get(st.lang) || 0
      if (n < LANG_STATION_MIN) continue
      out.push({
        id: 'lang:' + st.lang,
        name: st.name,
        kind: 'lang',
        langs: [st.lang],
        cover: covers.get(st.lang) || '',
        image: covers.get(st.lang) || '',
        count: n,
      })
    }
    return out
  } catch (e) {
    console.error('language stations:', String((e && e.message) || e))
    return []
  }
}
// Станции эр: полка по десятилетиям выпуска.
//
// Зачем отдельная полка, а не настройка: бриф (дока №8) — 66% россиян любят
// музыку 90-х, пик значимой музыки ~17 лет. Это не «ретро-вайб», а самый
// большой ностальгический сегмент. Показываем только те десятилетия, где
// год известен хотя бы у ERA_STATION_MIN треков: полка, которая отдаёт
// треть треков и врёт про остальные, хуже отсутствия полки.
function eraStations() {
  const db = getCatalog()
  if (!db) return []
  try {
    const rows = db.prepare(
      'SELECT (release_year / 10) * 10 AS d, COUNT(*) AS n, (SELECT cover_url FROM tracks t2 WHERE (t2.release_year / 10) * 10 = (t.release_year / 10) * 10 AND t2.cover_url <> \'\' LIMIT 1) AS cover FROM tracks t WHERE release_year > 0 GROUP BY d ORDER BY d',
    ).all()
    const counts = new Map()
    for (const r of rows) counts.set(Number(r.d), { n: Number(r.n), cover: r.cover || '' })
    return eraStationList(counts, { min: ERA_STATION_MIN })
  } catch (e) {
    console.error('era stations:', String((e && e.message) || e))
    return []
  }
}

// Настроения по КАТАЛОГУ, а не по 49 локальным файлам: раньше кнопка влияла на 1% выдачи.
// Кластеры считаются по векторам MuQ, имя — по преобладающему жанру участников.
const catalogMoodCache = (globalThis.__catalogMoodCache ||= { at: 0, list: null, centers: null })
function catalogMoodStations() {
  const db = getCatalog()
  if (!db) return []
  const now = Date.now()
  if (catalogMoodCache.list && now - catalogMoodCache.at < STATIONS_TTL) return catalogMoodCache.list
  try {
    if (countWithVectors(db) < 200) return []
    const rows = listWithVectors(db)
    if (rows.length < 200) return []
    // Выборка: кластеры по всей истории не нужны, шаг держит пропорции жанров.
    const step = Math.max(1, Math.floor(rows.length / 1200))
    const sample = []
    for (let i = 0; i < rows.length; i += step) {
      const r = rows[i]
      sample.push({ v: r.vec, genre: r.genre || '', cover: r.cover_url || '', id: r.id })
    }
    const clusters = kmeansRows(sample, 8, 10, 42)
    const list = []
    const centers = []
    // Имена: преобладающий жанр. Если жанр повторился — добавляем второй жанр кластера,
    // иначе в списке три «Dance» подряд и непонятно, чем они отличаются.
    const used = new Set()
    clusters.forEach((c, i) => {
      const byGenre = new Map()
      for (const m of c.members) if (m.genre) byGenre.set(m.genre, (byGenre.get(m.genre) || 0) + 1)
      const ranked = [...byGenre.entries()].sort((a, b) => b[1] - a[1])
      let name = ranked.length ? ranked[0][0] : 'Разное'
      // Расширяем имя, пока не станет уникальным: жанр → жанр·второй → жанр·второй·третий → +номер.
      for (let depth = 1; used.has(name); depth += 1) {
        const extra = ranked[depth] ? ranked[depth][0] : ''
        name = extra && !name.split(' · ').includes(extra)
          ? name + ' · ' + extra
          : (ranked.length ? ranked[0][0] : 'Разное') + ' ' + (i + 1)
      }
      used.add(name)
      let cover = ''
      for (const m of c.members) if (m.cover) { cover = m.cover; break }
      list.push({ id: 'mood:' + (i + 1), name, kind: 'mood', cover, image: cover, count: c.members.length })
      centers.push(c.center)
    })
    catalogMoodCache.at = now
    catalogMoodCache.list = list
    catalogMoodCache.centers = centers
    return list
  } catch (e) {
    console.error('catalog moods:', String((e && e.message) || e))
    return []
  }
}

// --- Добор каталога по вкусу -------------------------------------------------
// Каталог плоский (1.87 трека на артиста), поэтому волне не из чего строить цепочки.
// Берём то, что человек выбрал сам: поиск, плейлист, лайк, онбординг, история.
// Тянем топ-треки из Deezer, iTunes как fallback, и считаем векторы. Фоном и тихо:
// при воспроизведении пауза, батчами, с потолком на запуск.
const GROW = (globalThis.__grow ||= { running: false, at: 0, added: 0, failed: 0, artists: 0, last: '', ts: 0, itunes: 0, auto: 0, text: 0, rows: 0, capped: false })
// Потолок одного прогона: каталог растёт раз в сутки, и без предела один
// прогон по поискам и плейлистам заливал бы сотни случайных треков за раз.
const GROW_CAP = Math.max(1, Number(process.env.GROW_CAP || 150))


/**
 * Затравки пополнения: что человек выбрал сам, а не что играло фоном.
 *
 * Сигналы от честного к слабому: поиск (искал руками), плейлист (добавил
 * осознанно), лайк (явное действие), онбординг (выбор при первом запуске),
 * история (фон). Склейка, дедуп и веса живут в taste-seeds.mjs — там же тесты.
 */
/**
 * Любимые артисты по истории — то, от чего идёт граф.
 *
 * Считается тем же buildProfile, что и волна: иначе затравки пополнения
 * и буст в выдаче шли бы от разных «любимых» и расходились бы между собой.
 */
function topOfProfile(db, events) {
  try {
    const p = buildProfile(db, eventsWithDislikes(events || []), {})
    return (p && p.topArtists) || []
  } catch { return [] }
}

function tasteSeeds(db, events, limit = 12, topArtists = null) {
  // кто уже есть в каталоге и в каком объёме — чтобы не досчитывать пустое
  const counts = new Map()
  try {
    for (const r of db.prepare('SELECT artist, COUNT(*) AS n FROM tracks JOIN vectors ON vectors.track_id=tracks.id GROUP BY artist').all()) {
      counts.set(String(r.artist).toLowerCase(), Number(r.n))
    }
  } catch { /* пустой каталог */ }
  let onboarding = []
  try {
    const choice = readChoice(path.join(DATA_DIR, 'onboarding.json'))
    onboarding = ((choice && choice.artists) || []).map((name) => ({ name, w: 3, source: 'onboarding' }))
  } catch { /* нет онбординга */ }
  let playlists = []
  try { playlists = listCatalogPlaylists() } catch { playlists = [] }
  // Затравки из графа и дефицит по ним: сколько соседей ещё не в каталоге.
  // Дефицит считается здесь, а не берётся константой: он меняется вместе
  // с вкусом (другой topArtists) и с каталогом (пополнение закрывает дыру).
  const graphSeeds = affinitySeeds(artistGraph(), (topArtists || []))
  const graphMissing = graphSeeds.filter((s) => !counts.has(String(s.name).toLowerCase())).length
  const reserve = graphReserve(graphMissing)
  return mergeTasteSeeds(
    [
      ...seedsFromSearches(readSearches()),
      ...seedsFromPlaylists(playlists),
      ...seedsFromLikes(events || []),
      ...onboarding,
      ...seedsFromHistory(feedbackEvents(events), eventWeight),
      // Похожие артисты: соседи любимых из графа. Вес низкий (как у истории),
      // потому что это вывод, а не действие человека, но именно они закрывают
      // дыру в каталоге: из 12468 рёбер графа в каталог ведут только 2482.
      ...graphSeeds,
    ],
    // Квота для графа: без неё соседи любимых не попадают в список вообще —
    // история даёт 111 затравок с весами выше, и все 12 слотов уходят ей.
    // Размер квоты — по дефициту, а не константой: 18 незакрытых соседей
    // дают 4 слота, останется два — два, ноль — ноль. Вкус и каталог
    // меняются, и квота меняется вместе с ними.
    // Поиск и лайк по-прежнему первыми: квота решает «кто попал»,
    // порядок в списке — по весу.
    { limit, counts, reserve: { graph: reserve } },
  )
}

// Deezer из этой сети флапает: ~12% запросов падают ConnectTimeout на ~10 с.
// Без повтора один таймаут убивал артиста до конца прогона.
async function deezerJson(url, attempts = 3) {
  let lastErr = null
  for (let i = 0; i < attempts; i += 1) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(8000) })
      const j = await r.json()
      if (j && j.error) throw new Error('deezer: ' + (j.error.message || j.error.type || 'error'))
      return j
    } catch (e) {
      lastErr = e
      await new Promise((r) => setTimeout(r, 400 * (i + 1)))
    }
  }
  throw lastErr || new Error('deezer: нет ответа')
}

// Deezer не знает коллаборацию одной строкой: «Astxr, VESUVY, MC ETERNA» ищем по частям.
const ARTIST_SPLIT_RE = /\s*(?:,|&|\/|\bfeat\.?\b|\bft\.?\b|\bvs\.?\b|\bx\b|\bwith\b)\s*/i
function artistQueries(name) {
  const full = String(name || '').trim()
  const parts = full.split(ARTIST_SPLIT_RE).map((x) => x.trim()).filter(Boolean)
  return [...new Set([full, ...parts])].filter(Boolean)
}

// Ключ трека для склейки источников: регистр, пробелы и пунктуация не должны
// делать из одного трека два. Нормализация та же, что в growArtistMatch.
function growTrackKey(artist, title) {
  const n = (s) => String(s || '').toLowerCase().normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9а-яё]+/gi, ' ')
    .trim()
  return n(artist) + '|' + n(title)
}

// Поиск Deezer по artist:"имя" цепляет чужие треки («Sei Lean» → «Lean on Me»,
// «Astxr» → «Astro»/«Artist»). В каталог берём только реальное совпадение артиста.
function growArtistMatch(query, track) {
  const n = (s) => String(s || '').toLowerCase().normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9а-яё]+/gi, ' ')
    .trim()
  const q = n(query)
  if (q.length < 3) return false
  const cands = [track && track.artist && track.artist.name, ...((track && track.contributors) || []).map((c) => c && c.name)]
  return cands.some((c) => {
    const v = n(c)
    if (v.length < 3) return false
    return v === q || v.includes(q) || q.includes(v)
  })
}

/**
 * Треки артиста в iTunes. Deezer не знает часть артистов вообще (CASAP — новый
 * slowed-артист: поиск отдаёт «Camino a mi casa» и «Lunatico»), а iTunes находит
 * и отдаёт превью. Сверка артиста живёт в grow-sources.mjs — на ней тесты.
 */
function growItunesTracks(name, perArtist) {
  return itunesTracksFor(name, perArtist, itunesSearch)
}

// /artist/{id}/top у мелких артистов пустой (HYUK, DJ XS, PLAYA SSK — 0 треков),
// а /search?q=artist:"имя" их находит. Берём оба источника и склеиваем по id.
async function growTracksFor(hit, name, perArtist) {
  const seen = new Map()
  const add = (list, requireMatch) => {
    for (const t of list || []) {
      if (!t || !t.id || !t.title || !t.artist || !t.preview) continue
      if (requireMatch && !growArtistMatch(name, t)) continue
      if (!seen.has(String(t.id))) seen.set(String(t.id), t)
    }
  }
  try {
    const tj = await deezerJson('https://api.deezer.com/artist/' + hit.id + '/top?limit=' + perArtist)
    add(tj.data, false)
  } catch { /* top недоступен — не критично */ }
  if (seen.size < perArtist) {
    try {
      const q = 'artist:"' + name + '"'
      const sj = await deezerJson('https://api.deezer.com/search?q=' + encodeURIComponent(q) + '&limit=' + (perArtist * 2))
      add(sj.data, true)
    } catch { /* поиск недоступен — работаем на том, что есть */ }
  }
  return [...seen.values()].slice(0, perArtist)
}

/**
 * Запрос, который не артист, а жанр или настроение («hardtekk», «nightcore»).
 * Сверку артиста здесь делать нельзя — она отсечёт всё, что нашлось.
 * Сначала Deezer, затем iTunes: он отдаёт жанр, без которого трек невидим станциям.
 */
async function growTracksByText(query, perArtist) {
  const seen = new Map()
  const take = (t) => {
    if (!t || !t.id || !t.title || !t.artist || !t.preview) return
    if (!seen.has(String(t.id))) seen.set(String(t.id), t)
  }
  try {
    const sj = await deezerJson('https://api.deezer.com/search?q=' + encodeURIComponent(query) + '&limit=' + (perArtist * 2))
    for (const t of sj.data || []) take(t)
  } catch { /* Deezer недоступен — пробуем iTunes */ }
  if (!seen.size) {
    try {
      const list = await itunesSearch(query, perArtist * 2)
      for (const t of list || []) {
        take({ id: t.id, title: t.title, artist: { name: t.artist }, album: { title: t.album, cover_big: t.cover }, preview: t.preview, rank: 0, genre: t.genre })
      }
    } catch { /* iTunes недоступен — работаем на том, что есть */ }
  }
  return [...seen.values()].slice(0, perArtist)
}

async function growFromTaste(db, { perArtist = 8 } = {}) {
  if (GROW.running) return GROW
  GROW.running = true
  GROW.at = Date.now()
  GROW.added = 0
  GROW.failed = 0
  GROW.text = 0
  GROW.rows = 0
  GROW.capped = false
  try {
    const busy = () => Date.now() - (globalThis.__playbackAt || 0) < 20000 || publicSeed().running
    const batch = growthBatch(db, GROW, GROW_CAP, busy,
      preview => embedTrackUrl(`http://127.0.0.1:${PORT}/audio?noMark=1&u=` + encodeURIComponent(preview), true))
    if (batch.stopped()) return GROW
    try {
      const resumed = await fetch(EMBED_URL + '/resume', { method: 'POST', signal: AbortSignal.timeout(3000) })
      if (!resumed.ok) throw new Error('resume')
      globalThis.__embedderPaused = false
    } catch {
      GROW.offline = true
      GROW.last = 'Анализатор недоступен'
      return GROW
    }
    await batch.recover()
    if (batch.stopped()) { if (GROW.ready) GROW.ts = Date.now(); return GROW }
    const { events } = readListen()
    const candidates = tasteSeeds(db, events, 72, topOfProfile(db, events))
    const offset = candidates.length ? (GROW.cursor || 0) % candidates.length : 0
    const seeds = candidates.slice(offset).concat(candidates.slice(0, offset)).slice(0, 12)
    GROW.artists = seeds.length
    for (const a of seeds) {
      if (batch.stopped()) break
      GROW.cursor = ((GROW.cursor || 0) + 1) % candidates.length
      try {
        // Коллаборацию («Astxr, VESUVY, MC ETERNA») Deezer одной строкой не знает:
        // пробуем полное имя, затем каждую часть — берём первый осмысленный хит.
        let hit = null
        for (const q of artistQueries(a.name)) {
          const sj = await deezerJson('https://api.deezer.com/search/artist?q=' + encodeURIComponent(q) + '&limit=1').catch(() => ({ data: [] }))
          const h = (sj.data || [])[0]
          if (h && h.id) { hit = h; break }
        }
        // Deezer знает не всех: у новых и мелких артистов он пуст, а iTunes есть.
        let tracks = []
        let fromItunes = false
        if (hit && hit.id) tracks = await growTracksFor(hit, hit.name || a.name, perArtist).catch(() => [])
        tracks = tracks.filter(t => {
          const row = findByKey(db, (t.artist && t.artist.name) || a.name, t.title)
          return !row || !getVector(db, row.id)?.length
        })
        // Добираем iTunes, когда Deezer НЕДОДАЛ, а не только когда он пуст.
        //
        // Раньше здесь стояло `if (!tracks.length)`, и один посредственный трек
        // из Deezer закрывал богатый источник. Замер на живых затравках:
        // у DJ XS Deezer /top пуст, а поиск отдаёт один чужой «Impilo Yase Ebusuku» —
        // и восьми настоящих треков из iTunes не появлялось. У Astxr то же:
        // Deezer давал один FAVYALA вместо двадцати. Именно поэтому у владельца
        // 8 из 10 любимых треков не было в каталоге.
        const needMore = tracks.length < perArtist
        if (needMore) {
          const it = await growItunesTracks(a.name, perArtist * 3)
          if (it.length) {
            // Приводим к форме Deezer-трека: дальше код общий.
            const mapped = it.map((t) => ({ id: t.id, title: t.title, artist: { name: t.artist }, album: { title: t.album, cover_big: t.cover }, preview: t.preview, rank: 0, genre: t.genre }))
            // Склейка по нормализованному artist+title, а не по id: у Deezer и
            // iTunes разные пространства идентификаторов, и один и тот же трек
            // пришёл бы дважды. upsertTrack потом всё равно дедуплицирует по key,
            // но здесь важно не тратить слоты perArtist на дубли.
            const seenKey = new Set(tracks.map((t) => growTrackKey((t.artist && t.artist.name) || a.name, t.title)))
            for (const t of mapped) {
              const k = growTrackKey((t.artist && t.artist.name) || a.name, t.title)
              if (seenKey.has(k)) continue
              const existing = findByKey(db, t.artist.name || a.name, t.title)
              if (existing && getVector(db, existing.id)?.length) continue
              seenKey.add(k)
              tracks.push(t)
              if (tracks.length >= perArtist) break
            }
            fromItunes = true
            GROW.itunes = (GROW.itunes || 0) + 1
          }
        }
        // Не артист, а жанр или настроение («hardtekk», «nightcore»): сверка по
        // артисту тут бессмысленна — ищем треки по тексту самого запроса.
        const textOk = a.sources && (a.sources.includes('search') || a.sources.includes('playlist'))
        if (!tracks.length && textOk) {
          tracks = await growTracksByText(a.name, perArtist)
          if (tracks.length) { GROW.text += 1; GROW.last = 'по запросу: ' + a.name }
        }
        if (!tracks.length) { GROW.last = 'нет треков с превью: ' + a.name; continue }
        if (fromItunes) GROW.last = 'iTunes: ' + a.name
        for (const t of tracks) {
          if (batch.stopped()) break
          const artistName = (t.artist && t.artist.name) || a.name
          const { id, inserted } = upsertTrack(db, {
            deezer_id: String(t.id),
            artist: artistName,
            title: t.title,
            album: (t.album && t.album.title) || null,
            preview_url: t.preview,
            cover_url: (t.album && t.album.cover_big) || null,
            // Жанр: у Deezer-ветки он пуст, у iTunes приходит из primaryGenreName.
            // Без жанра пополненные треки невидимы жанровым и деятельным станциям.
            genre: t.genre || null,
            // Стилевой тег — по жанру iTunes, чтобы пополненные треки попадали
            // в плитки стилей и профиль онбординга, а не висели без тега.
            tag: styleTagForGenre(t.genre),
            popularity: Number(t.rank) || 0,
          })
          if (inserted) GROW.rows += 1
          await batch.analyze(id, t.preview, inserted)
        }
      } catch (e) {
        GROW.failed += 1
        GROW.last = String((e && e.message) || e).slice(0, 120)
      }
    }
    if (GROW.ready) GROW.ts = Date.now()
  } finally {
    GROW.running = false
  }
  return GROW
}

// --- Онлайн-радио по вкусу --------------------------------------------------
// Пока каталог маленький и общий для всех, волна должна уметь спрашивать
// интернет про конкретного человека: его артистов, похожих на них и опоры
// выбранных стилей. Кандидаты приходят из iTunes (там есть превью и обложки,
// а полный звук потом резолвится тем же путём, что и у свежих релизов),
// похожих артистов даёт граф Deezer. Результат живёт в памяти и пересобирается
// при смене вкуса; фоновое пополнение каталога (/grow) продолжает работать
// параллельно и со временем закрепляет найденное векторами.
const ONLINE_TTL = 6 * 3600 * 1000
const ONLINE = (globalThis.__waveOnline ||= {
  sig: '', gen: 0, pool: new Map(), artistCache: new Map(), ymArtistCache: new Map(), running: null, startedAt: 0, lastItunesAt: 0,
})

/**
 * Треки артиста из Яндекса для онлайн-пула. Только при подключённом токене:
 * без него пул наполняется прежним путём (iTunes/каталог), поведение не меняется.
 * Результат кэшируется на тот же TTL, что и радио iTunes.
 */
async function yandexSeedTracks(name) {
  if (!ymToken() || ymAuthState().state === 'expired') return []
  ONLINE.ymArtistCache ||= new Map()
  const key = String(name || '').trim().toLowerCase()
  if (!key) return []
  const hit = ONLINE.ymArtistCache.get(key)
  if (hit && Date.now() - hit.at <= ONLINE_TTL) return hit.tracks
  let rows = []
  try { rows = await within(ymSearch(name, 25), 2500) || [] } catch { rows = [] }
  // Только треки, где затравка реально указана среди исполнителей: поиск
  // Яндекса по имени цепляет совпадения по названию и чужим однофамильцам
  // («Samik» → Cheikh Adda — Samik Ayniya (Live), «Flame Runner» → Eru Flow
  // Flame — Blade Runner). Такие треки — мусор в волне, а не «твой артист».
  const seen = new Set()
  const tracks = []
  for (const r of rows) {
    if (!r || !/^ym:\d+:\d*$/.test(String(r.id || '')) || !r.title || !r.artist) continue
    if (!(Number(r.duration) > 30) || isHolidayTitle(r.title)) continue
    if (!yandexArtistMatches(name, r.artist)) continue
    const id = String(r.id)
    if (seen.has(id)) continue
    seen.add(id)
    tracks.push(r)
  }
  ONLINE.ymArtistCache.set(key, { at: Date.now(), tracks })
  while (ONLINE.ymArtistCache.size > 400) ONLINE.ymArtistCache.delete(ONLINE.ymArtistCache.keys().next().value)
  return tracks
}


/**
 * Треки артиста из SoundCloud для онлайн-пула: полный звук через /sc-audio.
 * Поиск SC шумный (ремиксы чужих каналов, короткие сниппеты), поэтому
 * оставляем только треки, где затравка реально указана в кредите, и не
 * короче 45 секунд.
 */
function scSeedTracks(name, rows) {
  const out = []
  const seen = new Set()
  for (const r of Array.isArray(rows) ? rows : []) {
    if (!r || r.source !== 'soundcloud' || !/^sc:\d+$/.test(String(r.id || '')) || !/^https?:\/\//i.test(String(r.url || ''))) continue
    if (r.policy === 'SNIP') continue
    const dur = Number(r.duration) || 0
    if (dur < 45) continue
    if (!r.title || !r.artist || isHolidayTitle(r.title)) continue
    if (!scArtistMatches(name, r)) continue
    const id = String(r.id)
    if (seen.has(id)) continue
    seen.add(id)
    out.push(r)
    if (out.length >= 10) break
  }
  return out
}

/** Популярные артисты стиля в каталоге — запасные опоры, если курируемых нет. */
function topArtistsByTag(db, tag, n = 4) {
  try {
    return db.prepare('SELECT artist, COUNT(*) AS c FROM tracks WHERE lower(tag) = ? GROUP BY lower(artist) ORDER BY c DESC, MAX(popularity) DESC LIMIT ?')
      .all(tag, n).map((r) => r.artist).filter(Boolean)
  } catch { return [] }
}

/**
 * Затравки онлайн-радио: артисты онбординга/истории и опоры выбранных стилей.
 * Возвращает артистов с весом: свои — выше, опоры стиля — чуть ниже, история — база.
 */
function onlineSeedsForTaste(db, events, choice) {
  const base = buildTasteSeeds({ choice, events, downloads: readDownloads() })
  const out = []
  const seen = new Set()
  const addArtist = (name, weight, source, style) => {
    const value = canonicalArtist(name)
    const key = String(value || '').trim().toLowerCase()
    if (!key || seen.has(key) || out.length >= 28) return
    seen.add(key)
    out.push({ kind: 'artist', value: String(value).trim(), weight, source, style: style || null })
  }
  for (const s of base) {
    if (s.kind === 'artist') { addArtist(s.value, s.weight, s.source, null); continue }
    if (s.kind !== 'style') continue
    let anchors = styleAnchors(s.value)
    if (!anchors.length) anchors = topArtistsByTag(db, s.value, 3)
    for (const a of anchors.slice(0, 4)) addArtist(a, s.weight * 0.9, 'style', s.value)
  }
  // Импортированные плейлисты/лайки и выбранные треки: их артисты — тоже
  // сигнал вкуса. Особенно важно для тех, кто пришёл через Яндекс и не выбрал
  // ни плиток, ни артистов вручную.
  try {
    const ids = [...new Set([...(choice?.trackIds || []), ...(choice?.likedIds || []), ...(choice?.playlistIds || [])])]
      .map(Number).filter((n) => Number.isFinite(n)).slice(0, 200)
    if (ids.length) {
      const rows = db.prepare(`SELECT artist, COUNT(*) AS c FROM tracks WHERE id IN (${ids.map(() => '?').join(',')}) GROUP BY lower(artist) ORDER BY c DESC LIMIT 6`).all(...ids)
      for (const r of rows) for (const part of splitArtistName(r.artist)) addArtist(part, 2.5, 'onboarding', null)
    }
  } catch { /* старый каталог или битые id — не критично */ }
  return out
}

/** Затравки онлайн-радио для «волны по треку»: артисты самого трека. */
function onlineSeedsForSeed(artist) {
  const out = []
  const seen = new Set()
  for (const part of splitArtistName(canonicalArtist(artist))) {
    const value = String(part || '').trim()
    const key = value.toLowerCase()
    if (!key || key.length < 2 || seen.has(key)) continue
    seen.add(key)
    out.push({ kind: 'artist', value, weight: 3, source: 'seed', style: null })
    if (out.length >= 4) break
  }
  return out
}

/** Похожие артисты через Deezer: поиск артиста → /related. */
async function onlineRelatedArtists(name) {
  let hit = null
  for (const q of artistQueries(name)) {
    try {
      const sj = await deezerJson('https://api.deezer.com/search/artist?q=' + encodeURIComponent(q) + '&limit=3', 1)
      hit = (sj.data || []).find((a) => a && a.name && artistMatches(q, a.name)) || null
    } catch { hit = null }
    if (hit) break
  }
  if (!hit) return []
  const rj = await deezerJson('https://api.deezer.com/artist/' + hit.id + '/related?limit=8', 1)
  return (rj.data || []).map((a) => a && a.name).filter(Boolean)
}

/**
 * Фоновое наполнение онлайн-пула. Один прогон — по одному артисту за раз с
 * паузой, чтобы не злить iTunes; останавливается при смене вкуса или через
 * 25 с, результаты копятся в ONLINE.pool и переживают несколько запросов волны.
 */
function startOnlineRefresh(db, sig, seeds, gen, opts = {}) {
  if (ONLINE.running && ONLINE.runningGen === gen) return
  // Прогон по этому набору затравок уже завершён: не перезапускаем его на
  // каждый запрос волны. Повторный прогон заново тасует ограниченный пул
  // (одни и те же треки вытесняют друг друга), и один и тот же salt начинал
  // выдавать разные треки. Перезапуск — только при смене вкуса или по TTL.
  if (ONLINE.doneGen === gen && ONLINE.sig === sig && Date.now() - (ONLINE.doneAt || 0) < ONLINE_TTL) return
  // Пул привязан к поколению: если вкус сменился, старый прогон дописывает
  // в свой (уже отвязанный) словарь и не может загрязнить новый.
  const pool = ONLINE.pool
  let task = null
  task = (async () => {
    try {
      const known = new Set()
      try {
        for (const r of db.prepare('SELECT t.artist, t.title FROM tracks t JOIN vectors v ON v.track_id = t.id').all()) {
          known.add(trackKey(r.artist, r.title))
        }
      } catch { /* каталог без векторов — просто не сверяем */ }
      const seedInfoOf = (seed) => ({
        value: seed.value,
        weight: seed.weight,
        style: seed.style,
        label: seed.style ? tagLabel(seed.style) : seed.value,
        relatedTo: seed.relatedTo || null,
      })
      const put = (item) => {
        if (!item) return
        const key = trackKey(item.artist, item.title)
        if (known.has(key)) return
        const prev = pool.get(key)
        if (prev) {
          // При равной оценке выбор детерминированный: Яндекс важнее iTunes
          // (полный трек против превью), дальше — имя затравки.
          const a = item, b = prev
          const srcA = a.source === 'yandex' ? 0 : 1, srcB = b.source === 'yandex' ? 0 : 1
          const notBetter = a.onlineScore < b.onlineScore ||
            (a.onlineScore === b.onlineScore && (srcA > srcB || (srcA === srcB && String(a.seed || '') >= String(b.seed || ''))))
          if (notBetter) return
        }
        pool.set(key, item)
        while (pool.size > 480) pool.delete(pool.keys().next().value)
      }
      const addYandex = (seed, tracks) => {
        const seedInfo = seedInfoOf(seed)
        for (let yi = 0; yi < (tracks || []).length; yi += 1) {
          if (ONLINE.gen !== gen || sig !== ONLINE.sig) return
          const t = tracks[yi]
          put(yandexOnlineWaveItem(t, seedInfo, scoreOnlineTrack({ via: 'artist', position: yi }, seed)))
        }
      }
      const addRadio = (seed, tracks) => {
        const seedInfo = seedInfoOf(seed)
        for (const e of tracks || []) {
          if (ONLINE.gen !== gen || sig !== ONLINE.sig) return
          put({ ...onlineWaveItem(e, seedInfo, scoreOnlineTrack(e, seed)), fallback: true })
        }
      }
      const addSoundCloud = (seed, tracks) => {
        const seedInfo = seedInfoOf(seed)
        for (let si = 0; si < (tracks || []).length; si += 1) {
          if (ONLINE.gen !== gen || sig !== ONLINE.sig) return
          // 0.99: при равной позиции первый трек Яндекса (быстрый поток)
          // остаётся ведущим, а SoundCloud во втором проходе обгоняет вторые
          // треки Яндекса и добавляет ремиксы/slowed-версии в волну.
          const item = soundcloudOnlineWaveItem(tracks[si], seedInfo, scoreOnlineTrack({ via: 'artist', position: si }, seed) * 0.99)
          if (item) put(item)
        }
      }
      const harvest = async (seed) => {
        if (ONLINE.gen !== gen || sig !== ONLINE.sig) return
        const cacheKey = String(seed.value).toLowerCase()
        let entry = ONLINE.artistCache.get(cacheKey)
        if (entry && Date.now() - entry.at <= ONLINE_TTL) {
          addYandex(seed, entry.ymTracks)
          addSoundCloud(seed, entry.scTracks)
          addRadio(seed, entry.tracks)
          return
        }
        const deps = {
          itunesSearch: (q, lim) => within(itunesSearch(q, lim), 3500),
          relatedArtists: (name) => within(onlineRelatedArtists(name), 2500),
        }
        // Яндекс — основной источник: полный трек напрямую, без YouTube-резолва.
        // Если Яндекс знает артиста, iTunes для этой затравки не трогаем совсем:
        // там однофамильцы (Eightsight — Racks, US-рэпер вместо русского
        // slowed-артиста) и превью-соседи, которые через /yt-audio часто не
        // открываются. iTunes-радио — только запасной вариант для артистов,
        // которых Яндекс не нашёл (или когда токена нет): его треки получают
        // fallback и выбираются лишь после всех яндексовских.
        // SoundCloud ищем параллельно с Яндексом: он даёт то, чего в Яндексе
        // нет (ремиксы, slowed/sped-версии, андеграунд), но не должен
        // задерживать первый урожай Яндекса.
        // MANGO_SC_WAVE=0 отключает SoundCloud в волне: офлайн-фикстуры
        // подменяют только те хосты, что им нужны, а scSearch умеет
        // проваливаться в yt-dlp (реальная сеть/процесс) и тогда тормозит
        // весь урожай. В обычном приложении флаг не задан — SC включён.
        // Для discovery-затравок не запускаем медленный yt-dlp-фолбэк:
        // только прямой API с коротким сроком, иначе первый холодный запрос
        // ждал бы фазу новых артистов по 5.5 с на каждого.
        const scPromise = process.env.MANGO_SC_WAVE === '0'
          ? Promise.resolve([])
          : seed.relatedTo
            ? within(scSearchDirect(seed.value, { limit: 10, timeoutMs: 2000 }).catch(() => []), 2000)
            : within(scSearch(seed.value, 10, 5500), 5500)
        const ymTracks = await yandexSeedTracks(seed.value).catch(() => [])
        if (ONLINE.gen !== gen || sig !== ONLINE.sig) return
        addYandex(seed, ymTracks)
        const scRows = scSeedTracks(seed.value, await scPromise)
        if (ONLINE.gen !== gen || sig !== ONLINE.sig) return
        addSoundCloud(seed, scRows)
        const radio = seed.relatedTo ? [] : ((ymTracks.length || scRows.length) ? [] : await within(fetchArtistRadio(seed.value, deps), 4500).catch(() => []))
        if (ONLINE.gen !== gen || sig !== ONLINE.sig) return
        entry = { at: Date.now(), tracks: radio || [], ymTracks: ymTracks || [], scTracks: scRows }
        ONLINE.artistCache.set(cacheKey, entry)
        while (ONLINE.artistCache.size > 400) ONLINE.artistCache.delete(ONLINE.artistCache.keys().next().value)
        addRadio(seed, entry.tracks)
      }
      // Все затравки (до 28) собираем параллельно с разбегом 100 мс: Яндекс
      // отвечает быстро, хвост из 8 артистов больше не собирается 25 секунд
      // последовательно. После завершения прогон помечается doneGen, и пул
      // больше не меняется до смены вкуса — один и тот же salt стабилен.
      // «Новые артисты»: для 3 ведущих затравок берём похожих через Deezer
      // (не больше 3 на затравку, до 8 всего), исключая уже известных,
      // охлаждённых и недавно скипнутых, и ищем их в том же Яндексе/SC как
      // обычных артистов. Их треки получают discovery:true и причину
      // «похож на X»; iTunes-радио для них не запускаем.
      let discoveryTask = null
      if (opts.discovery) {
        const knownSeedKeys = new Set(seeds.map((s) => String(s.value || '').trim().toLowerCase()))
        let cooled = new Map()
        try { cooled = skippedArtistCooldowns(Array.isArray(opts.events) ? opts.events : [], { now: Date.now() }) } catch { cooled = new Map() }
        const bases = seeds.filter((s) => !s.style && s.source !== 'seed').slice(0, 4)
        discoveryTask = (async () => {
          try {
            const lists = await Promise.all(bases.map(async (s) => ({
              seed: s,
              names: await within(onlineRelatedArtists(s.value), 3000).catch(() => []),
            })))
            const discoverySeeds = []
            const seen = new Set()
            for (const { seed, names } of lists) {
              let taken = 0
              for (const raw of names || []) {
                const value = String(raw || '').trim()
                const key = value.toLowerCase()
                if (!key || key.length < 2 || knownSeedKeys.has(key) || seen.has(key)) continue
                if (cooled.size && isCooledArtistName(cooled, value)) continue
                seen.add(key)
                discoverySeeds.push({
                  kind: 'artist', value, weight: (Number(seed.weight) || 3) * 0.85,
                  source: 'related', style: null, relatedTo: seed.value,
                })
                taken += 1
                if (taken >= 3 || discoverySeeds.length >= 10) break
              }
              if (discoverySeeds.length >= 10) break
            }
            await Promise.all(discoverySeeds.map(async (seed, idx) => {
              if (idx > 0) await new Promise((r) => setTimeout(r, idx * 90))
              if (ONLINE.gen !== gen || sig !== ONLINE.sig) return
              try { await harvest(seed) } catch { /* один похожий артист не валит урожай */ }
            }))
          } finally {
            if (ONLINE.gen === gen) ONLINE.discoveryDoneGen = gen
          }
        })()
      }
      const FAST = 28
      const knownTask = Promise.all(seeds.slice(0, FAST).map(async (seed, idx) => {
        if (idx > 0) await new Promise((r) => setTimeout(r, idx * 100))
        try { await harvest(seed) } catch { /* один артист не валит урожай */ }
      }))
      await Promise.all(discoveryTask ? [knownTask, discoveryTask] : [knownTask])
      for (const seed of seeds.slice(FAST)) {
        if (ONLINE.gen !== gen || sig !== ONLINE.sig) break
        if (Date.now() - ONLINE.startedAt > 25000) break
        const wait = 180 - (Date.now() - ONLINE.lastItunesAt)
        if (wait > 0) await new Promise((r) => setTimeout(r, wait))
        try { await harvest(seed) } catch { /* пропускаем битую затравку */ }
        ONLINE.lastItunesAt = Date.now()
        await new Promise((r) => setTimeout(r, 60))
      }
    } finally {
      if (ONLINE.running === task) {
        ONLINE.running = null
        if (ONLINE.gen === gen) { ONLINE.doneGen = gen; ONLINE.doneAt = Date.now() }
      }
    }
  })()
  ONLINE.running = task
  ONLINE.runningGen = gen
}

/**
 * Кандидаты для текущей волны: стартуем фоновое наполнение и ждём не дольше
 * waitMs, пока наберётся достаточно (или закончится прогон).
 */
async function onlineWaveCandidates(db, { events, seedEvents = null, choice, onboarding, limit, waitMs, clean, skipKeys, share, salt = 0, seeds: seedOverride = null, poolTarget = null }) {
  let seeds = Array.isArray(seedOverride) && seedOverride.length ? seedOverride
    : onlineSeedsForTaste(db, Array.isArray(seedEvents) && seedEvents.length ? seedEvents : events, choice)
  // Артист, которого только что скипнули (2+ разных трека за 6 ч), не ведёт
  // волну 12 ч — ни сам, ни как соавтор скинутого коллаба. Иначе онбординг-
  // затравки (Maskid, NTLXSQ?) продолжали бы поставлять треки, которые
  // человек уже дважды пропустил.
  try {
    const cooled = skippedArtistCooldowns(Array.isArray(events) ? events : [], { now: Date.now() })
    if (cooled.size) {
      const kept = seeds.filter((s) => !isCooledArtistName(cooled, s.value))
      const chilled = seeds.filter((s) => isCooledArtistName(cooled, s.value))
      // Не оставляем волну на 5–6 затравках: при лимите 2 трека на затравку
      // онлайн кончается на ~12 слотах, и остальное занимает каталог. Если
      // некрутых затравок мало, охлаждённые идут запасом (их треки всё равно
      // отсеет cleanOnline, а не они сами — основу пула).
      seeds = kept.length >= Math.min(12, seeds.length) ? kept : [...kept, ...chilled]
    }
  } catch { /* фильтр затравок — не повод падать */ }
  if (!seeds.length) return []
  const hasSeedOverride = Array.isArray(seedOverride) && seedOverride.length > 0
  const sig = seeds.map((s) => s.value.toLowerCase() + '|' + (s.style || '')).join('||')
  const freshSig = sig !== ONLINE.sig
  if (freshSig) {
    ONLINE.sig = sig
    ONLINE.gen = (ONLINE.gen || 0) + 1
    ONLINE.pool = new Map()
    ONLINE.startedAt = Date.now()
    ONLINE.discoveryDoneGen = null
  }
  const gen = ONLINE.gen
  const ratio = Number.isFinite(share) ? share : onlineShare(onboarding)
  const onlineTarget = Math.max(1, Math.ceil(limit * ratio))
  // Ждём не меньше двух затравок: один артист и его соседи — это ещё не
  // разнообразие, а вот 16+ кандидатов уже дают выбор на всю волну.
  const want = Math.max(16, onlineTarget + 8)
  const enough = Math.max(1, Math.min(want, Number(poolTarget) > 0 ? Number(poolTarget) : want))
  // Запас +10 (а не +4): помимо первых 24 онлайн-слотов нужно ещё несколько
  // вторых треков, чтобы подмешать SoundCloud и не отдавать ему больше
  // ~четверти волны из-за соли/шума.
  const selectLimit = Math.max(onlineTarget + 10, 10)
  // Квота «новых артистов» — четверть онлайн-слотов (6 из 24). Для волны по
  // конкретному треку/плейлисту затравки заданы явно — там квоты нет.
  const discoveryQuota = hasSeedOverride ? 0 : Math.max(1, Math.round(onlineTarget * 0.25))
  const knownTarget = Math.max(1, onlineTarget - discoveryQuota)
  // Когда затравок мало (история после серии скипов), двух треков с артиста
  // не хватает на всю волну — добираем с той же затравки до 4, чтобы не
  // отдавать половину очереди каталогу.
  const maxPerSeed = Math.max(2, Math.min(4, Math.ceil((knownTarget + 4) / Math.max(1, seeds.length))))
  // Прежний прогон (если ещё жив) сам увидит новый gen и остановится; новый
  // стартует сразу и перехватывает ONLINE.running.
  startOnlineRefresh(db, sig, seeds, gen, { discovery: !hasSeedOverride, events })
  const t0 = Date.now()
  // Готовность пула = сколько онлайн-треков реально выберет selectOnline из
  // текущего пула (с учётом прослушанного за 14 дней, skipKeys, лимита
  // артистов и ведущих). Раньше считались строки/ёмкость «в лоб», и пул из
  // 78 треков, из которых половина уже слушана или делит артиста, объявлялся
  // готовым, отдавая 14 онлайн-слотов вместо 24. Пересчёт тяжёлый, поэтому
  // не чаще раза в 120 мс.
  let readyAt = 0
  let readyVal = false
  const poolReady = () => {
    if (ONLINE.pool.size < enough) return false
    const now = Date.now()
    if (now - readyAt < 120) return readyVal
    readyAt = now
    const cleaned = clean ? clean([...ONLINE.pool.values()]) : [...ONLINE.pool.values()]
    const knownOnly = cleaned.filter((it) => !(it && it.discovery === true))
    const knownCount = selectOnline(knownOnly, { limit: selectLimit, events, skipKeys, salt, maxPerSeed }).length
    // Знакомым нужно заполнить только их часть онлайн-слотов: остальное
    // займёт квота новых. Иначе при 23 доступных знакомых и target=24 пул
    // «не готов» никогда и первый запрос ждёт весь waitMs впустую.
    const enoughKnown = knownCount >= Math.min(enough, selectLimit, Math.max(1, onlineTarget - discoveryQuota))
    // Для волны с квотой новых ждём фоновую фазу подбора похожих артистов
    // (но не дольше 8 с), иначе первый ответ после старта хаба был бы без них.
    const discoveryPending = discoveryQuota > 0 && ONLINE.discoveryDoneGen !== gen && now - (ONLINE.startedAt || now) < 6000
    readyVal = enoughKnown && !discoveryPending
    return readyVal
  }
  // На смене вкуса и пока пул не готов (например, прогрев стартовал раньше
  // первого запроса) ждём первый урожай до waitMs; на готовом пуле — только
  // короткую догрузку 150 мс, дальше пул растёт фоном.
  const budget = (freshSig || !poolReady()) ? waitMs : Math.min(waitMs, 150)
  while (Date.now() - t0 < budget) {
    if (ONLINE.gen !== gen) break
    if (poolReady()) break
    if (!ONLINE.running) break
    await new Promise((r) => setTimeout(r, 60))
  }
  if (ONLINE.gen !== gen || !ONLINE.pool.size) return []
  const cleaned = clean ? clean([...ONLINE.pool.values()]) : [...ONLINE.pool.values()]
  // Знакомые артисты и «новые» выбираются раздельно: сначала обычный пул
  // (соль, лимиты, SoundCloud), затем до discoveryQuota новых артистов без
  // пересечения по кредитам с уже выбранными. mergeDiscoveryIntoOnline ставит
  // их после первых трёх слотов и равномерно внутри онлайн-части волны.
  const knownPool = cleaned.filter((it) => !(it && it.discovery === true))
  const discPool = cleaned.filter((it) => it && it.discovery === true)
  const pickedKnown = selectOnline(knownPool, { limit: selectLimit, events, skipKeys, salt, maxPerSeed })
  // Первые 3 слота оставляем быстрому Яндексу, дальше SoundCloud равномерно
  // подмешивается в онлайн-слоты (target = сколько онлайн берёт волна), иначе
  // выдача selectOnline отдавала бы в первые 18 слотов почти только Яндекс.
  const mixedKnown = interleaveOnlineSources(pickedKnown, { head: 3, target: onlineTarget })
  let disc = []
  if (discoveryQuota > 0 && discPool.length) {
    // Если знакомых не хватило на их часть онлайн-слотов (после скипов,
    // «уже слышал» и лимитов на артиста), добираем эти места новыми, а не
    // отдаём их каталогу: каталог — только запас, онлайн — основа.
    const discNeed = Math.min(onlineTarget, Math.max(discoveryQuota, onlineTarget - mixedKnown.length))
    const knownCredits = new Set()
    for (const it of mixedKnown.slice(0, onlineTarget)) {
      for (const part of splitArtistName(String(it.artist || ''))) {
        const k = normArtist(part)
        if (k) knownCredits.add(k)
      }
    }
    disc = selectOnline(discPool, {
      limit: Math.max(discNeed * 2, 4), events, skipKeys, salt,
      avoidCredits: knownCredits, maxPerCredit: 1,
    }).slice(0, discNeed)
  }
  if (!disc.length) return mixedKnown
  return mergeDiscoveryIntoOnline(mixedKnown, disc, { head: 3, target: onlineTarget })
}

// --- Тренды: «популярно прямо сейчас» ---------------------------------------
// Отдельный сигнал от вкуса. Чарты RU/KZ (русское) и US/GB (мировое) сливаются
// в один список: трек из двух чартов весит больше, чем топ-1 в одном.
// В волне это не источник выдачи, а добавка к оценке (см. liveTrends/trendBonus).
const TREND = (globalThis.__trend ||= { running: false, at: 0, ts: 0, tracks: 0, added: 0, embedded: 0, failed: 0, regions: [], last: '', auto: 0 })


/**
 * Превью для трека из чарта. В фиде Apple его нет, а без превью трек нельзя
 * ни сыграть, ни посчитать — значит ищем в двух источниках.
 *
 * Русский чарт в iTunes часто лежит транслитом («Дора» → «Dora»), поэтому
 * сверка артиста идёт через sameName: она понимает оба алфавита. Deezer идёт
 * вторым: он лучше знает русскоязычные и казахстанские релизы.
 */
/** Deezer-трек в общей форме. Превью там чаще, чем в iTunes, и лимит мягче. */
const asDeezerTrack = (t, artist) => ({
  id: String(t.id),
  title: t.title,
  artist: (t.artist && t.artist.name) || artist,
  album: (t.album && t.album.title) || '',
  cover: (t.album && t.album.cover_big) || '',
  preview: t.preview,
  genre: '',
})

/**
 * Превью для трека из чарта. В фиде Apple его нет, а без превью трек нельзя
 * ни сыграть, ни посчитать — значит ищем по двум источникам.
 *
 * Порядок важен и выведен замерами: Deezer первым (лимит мягче, русскоязычные
 * релизы есть, превью почти всегда), iTunes вторым и с паузой — он режет серию
 * запросов, и без паузы половина треков прогона оставалась без превью.
 *
 * Русский чарт в iTunes лежит транслитом («Дора» → «Dora»), поэтому сверка
 * артиста идёт через artistMatches, который понимает оба алфавита.
 */
async function trendPreview(artist, title) {
  // Цензурное название не найти ни в Deezer, ни в iTunes: там настоящий текст,
  // а в чарте Apple мат заменён на «***» («так п***й» против «так похуй»).
  // Такой запрос по названию гарантированно пуст, поэтому идём по артисту —
  // сверку по видимому префиксу делает trendTitleOk.
  const masked = String(title).includes('*')
  const queries = masked ? [artist, artist + ' ' + title, title] : [artist + ' ' + title, title]
  // Deezer: сначала точная пара, потом одно название — в чарте артист может
  // быть записан иначе («Icegergert & A-THIS 52»), а трек всё равно есть.
  for (const q of queries) {
    try {
      const sj = await deezerJson('https://api.deezer.com/search?q=' + encodeURIComponent(q) + '&limit=10')
      for (const t of sj.data || []) {
        if (!t || !t.preview || !t.title) continue
        if (!artistMatches(artist, (t.artist && t.artist.name) || '')) continue
        if (!trendTitleOk(title, t.title)) continue
        return asDeezerTrack(t, artist)
      }
    } catch { /* Deezer не ответил — идём в iTunes */ }
  }
  // iTunes: пауза перед серией запросов, иначе он начинает отвечать ошибкой.
  await new Promise((r) => setTimeout(r, 250))
  for (const q of queries) {
    let list = []
    try { list = await itunesSearch(q, 10) } catch { list = [] }
    for (const t of list || []) {
      if (!t || !t.preview) continue
      if (!artistMatches(artist, t.artist)) continue
      if (trendTitleOk(title, t.title)) return t
    }
  }
  return null
}

async function refreshTrending(db, { regions = DEFAULT_REGIONS, perChart = 50, max = 150 } = {}) {
  if (TREND.running) return TREND
  TREND.running = true
  TREND.at = Date.now()
  TREND.added = 0
  TREND.embedded = 0
  TREND.failed = 0
  TREND.tracks = 0
  try {
    const charts = {}
    for (const code of regions) {
      const { items, error } = await fetchChart(code, { limit: perChart })
      if (items.length) charts[code] = items
      else TREND.last = code + ': ' + (error || 'пусто')
    }
    TREND.regions = Object.keys(charts)
    const merged = mergeTrends(charts, { perChart, max })
    TREND.tracks = merged.length
    if (!merged.length) return TREND
    const now = Math.floor(Date.now() / 1000)
    const embedOne = async (id, preview) => {
      if (!preview) return false
      try {
        if (Date.now() - (globalThis.__playbackAt || 0) < 20000) return false
        const got = await embedTrackUrl(`http://127.0.0.1:${PORT}/audio?noMark=1&u=` + encodeURIComponent(preview), true)
        if (!got || !got.length) return false
        setVector(db, id, got, 'OpenMuQ/MuQ-MuLan-large')
        TREND.embedded += 1
        return true
      } catch { return false }
    }
    // true — трек в каталоге и с вектором; false — не вышло, попробуем ещё раз.
    const handleOne = async (t, rank) => {
      try {
        let row = findByKey(db, t.artist, t.title)
        let preview = (row && row.preview_url) || null
        if (!row) {
          // Нового трека в каталоге нет: нужны превью и жанр, иначе он мёртвый.
          const hit = await trendPreview(t.artist, t.title)
          if (!hit || !hit.preview) return false
          // Тот же релиз мог уже лежать в каталоге под настоящим названием:
          // поиск по ключу его не находит, потому что ключ собран из зацензуренного
          // названия чарта. deezer_id у них один, а колонка UNIQUE — вставлять нельзя.
          const same = findByDeezerId(db, String(hit.id))
          if (same) {
            row = same
            preview = same.preview_url || hit.preview
          } else {
            const { id, inserted } = upsertTrack(db, {
              deezer_id: String(hit.id),
              artist: t.artist,
              title: t.title,
              album: t.album || hit.album || null,
              preview_url: hit.preview,
              cover_url: t.cover || hit.cover || null,
              genre: t.genre || hit.genre || null,
              popularity: 100 - Math.min(99, rank),
            })
            if (inserted) TREND.added += 1
            row = { id }
            preview = hit.preview
          }
        }
        setTrend(db, row.id, rank, now)
        // Вектор: без него трек невидим волне. Раньше здесь стоял только upsert,
        // и «популярные» треки попадали в базу призраками.
        let vec = null
        try { vec = getVector(db, row.id) } catch { vec = null }
        if (vec && vec.length) return true
        if (!preview) preview = (db.prepare('SELECT preview_url FROM tracks WHERE id = ?').get(row.id) || {}).preview_url || null
        return await embedOne(row.id, preview)
      } catch (e) {
        TREND.last = String((e && e.message) || e).slice(0, 120)
        return false
      }
    }
    // Первый проход. Неудачи — не приговор: сеть до Deezer флапает.
    const missed = []
    for (let i = 0; i < merged.length; i += 1) {
      if (!(await handleOne(merged[i], i + 1))) missed.push(i)
    }
    // Второй проход по тем, кто не ответил с первого раза. Пауза нужна, чтобы
    // не долбить тот же edge-узел, который только что отвалился по таймауту.
    if (missed.length) {
      await new Promise((r) => setTimeout(r, 3000))
      for (const i of missed) {
        if (!(await handleOne(merged[i], i + 1))) TREND.failed += 1
      }
    }
    TREND.ts = Date.now()
  } finally {
    TREND.running = false
  }
  return TREND
}

// Каталожные полки меняются во время засева, независимо от локальных кластеров.
function catalogShelves() {
  const db = getCatalog()
  if (!db) return []
  const now = Date.now()
  const tracks = countTracks(db)
  if (catalogShelvesCache.db !== db || catalogShelvesCache.tracks !== tracks || now - catalogShelvesCache.at >= STATIONS_TTL) {
    Object.assign(catalogShelvesCache, { db, tracks, at: now,
      list: [...catalogGenreStations(), ...activityStations(), ...languageStations(), ...eraStations()] })
  }
  return catalogShelvesCache.list
}

async function localStations() {
  const local = await localStationClusters()
  const moods = catalogMoodStations()
  return { clusters: local.clusters, list: (moods.length ? moods : local.localList).concat(catalogShelves()) }
}

// Локальные кластеры и обложки по-прежнему считаем раз в 10 минут. Пока
// считается новое поколение, отдаём прошлые кластеры (stale-while-revalidate),
// а на старте прогреваем кэш в фоне, чтобы первый /stations не ловил k-means.
async function computeLocalStationClusters() {
  const clusters = kmeansRows(featureRows(), 8, 10, 42)
  let map = null
  if (clusters.length) {
    try { map = await navidromeSongMap(600) } catch { map = null }
  }
  const names = clusters.length ? nameClusters(clusters) : []
  const moodList = clusters.map((c, i) => {
    // «центральный» трек — максимальный косинус к центроиду; обложку берём у ближайшего,
    // для которого в Navidrome есть artwork (у части файлов его просто нет)
    const scored = c.members.map((r) => ({ r, s: cosV(c.center, r.v) })).sort((a, b) => b.s - a.s)
    let cover = ''
    for (const x of scored) {
      const it = localItem(x.r, map)
      if (it.cover) { cover = it.cover; break }
    }
    c.name = names[i] || 'Разное'
    return { id: 'local:' + (i + 1), name: c.name, kind: 'mood', cover, image: cover, count: c.members.length }
  })
  return { clusters, localList: moodList }
}

async function localStationClusters() {
  const now = Date.now()
  if (stationsCache.clusters && now - stationsCache.at < STATIONS_TTL) return stationsCache
  if (!stationsCache.pending) {
    stationsCache.pending = computeLocalStationClusters()
      .then(({ clusters, localList }) => {
        stationsCache.clusters = clusters
        stationsCache.localList = localList
        stationsCache.at = Date.now()
        return stationsCache
      })
      .finally(() => { stationsCache.pending = null })
  }
  // Устаревший кэш есть — не блокируем запрос, обновление идёт фоном.
  if (stationsCache.clusters) return stationsCache
  return stationsCache.pending
}

// Каталог: треки, которых нет в библиотеке. Волна читает его, если векторов достаточно,
// иначе падает на локальный rankMix (49 треков) — см. WAVE_CATALOG_MIN.

// Онбординг: кластеры каталога и выбор пользователя (холодный старт).
if (url.pathname === '/onboarding/library') {
  // Сколько музыки на диске уже стало векторами: холодный старт строит приор по ней.
  const onDisk = matchLibraryFiles(loadLibVectors(), libraryFileNames())
  const lib = libraryProfile(onDisk)
  return json(res, 200, { count: lib.count, ready: Boolean(lib.vec), artists: lib.artists })
}

if (url.pathname === '/onboarding/status') {
  const prof = readProfile(path.join(DATA_DIR, 'taste-onboarding.json'))
  let choice = null
  try { choice = readChoice(path.join(DATA_DIR, 'onboarding.json')) } catch { choice = null }
  return json(res, 200, { done: Boolean(prof), evidence: prof ? prof.evidence : 0, ts: prof ? prof.ts : 0, choice })
}

if (url.pathname === '/onboarding/progress') {
  return json(res, 200, globalThis.__onbJob || onbJobEmpty())
}

if (url.pathname === '/onboarding/tracks') {
  const db = getCatalog()
  if (!db) return json(res, 200, { tracks: [] })
  const words = (url.searchParams.get('q') || '').toLowerCase().trim().split(/\s+/).filter(Boolean).slice(0,8)
  const artists = new Set(url.searchParams.getAll('artist').map(s => s.toLowerCase()))
  const ids = new Set(url.searchParams.getAll('id').map(Number))
  const tracks = []
  for (const row of matrixFor(db).meta) {
    if (!row?.title || !row.artist) continue
    const label = `${row.artist} ${row.title}`.toLowerCase()
    if (words.length ? !words.every(w => label.includes(w)) : !ids.has(row.id) && !artists.has(row.artist.toLowerCase())) continue
    tracks.push({ id: row.id, artist: row.artist, title: row.title, preview: row.preview || row.preview_url, cover: row.cover || row.cover_url })
    if (tracks.length >= 40) break
  }
  return json(res, 200, { tracks })
}

if (url.pathname === '/onboarding/clusters') {
  // Каталог может быть пустым или недоступным — это норма для нового пользователя.
  // Плитки стилей тогда базовые (жанры), а не 503: холодный старт должен работать.
  const db = getCatalog()
  try {
    const tiles = buildStyleTiles(db, { minCount: 8, limit: 60 })
    const clusters = tiles.length >= 8 || !db ? tiles : buildClusters(db, { k: 12, perCluster: 40 })
    return json(res, 200, { clusters, tiles: tiles.length, byTag: tiles.length >= 8 })
  } catch (e) {
    return json(res, 500, { error: String((e && e.message) || e).slice(0, 200) })
  }
}

if (url.pathname === '/artists') {
  const q = (url.searchParams.get('q') || '').trim().toLowerCase()
  const limit = Math.min(20, Math.max(1, Number(url.searchParams.get('limit')) || 8))
  const index = await buildArtistIndex()
  if (!index.length) return json(res, 503, { error: 'каталог недоступен' })
  if (!q) {
    const top = index.slice()
      .sort((a, b) => {
        const la = (a.sources || []).indexOf('library') >= 0 ? 1 : 0
        const lb = (b.sources || []).indexOf('library') >= 0 ? 1 : 0
        return lb - la || b.count - a.count || a.name.localeCompare(b.name)
      })
      .slice(0, limit)
      .map(({ name, count }) => ({ name, count }))
    return json(res, 200, { artists: top, total: index.length })
  }
  const scored = []
  for (const a of index) {
    const score = scoreArtist(a.name, q)
    if (score > 0) scored.push({ name: a.name, count: a.count, score, lib: (a.sources || []).indexOf('library') >= 0 ? 1 : 0 })
  }
  // Онлайн-поиск: артистов нет ни в каталоге, ни в библиотеке — всё равно предлагаем.
  if (q.length >= 2) {
    try {
      const online = await itunesArtistSearch(q, 12)
      const have = new Set(index.map((a) => String(a.name || '').toLowerCase()))
      // Целое имя идёт первым: «AC/DC» не должно превращаться в «AC» и «DC».
      const addOnline = (name, score) => {
        const low = String(name || '').toLowerCase().trim()
        if (!low || have.has(low)) return
        have.add(low)
        scored.push({ name: String(name).trim(), count: 0, score, lib: 0, online: 1 })
      }
      online.forEach((name, i) => {
        addOnline(name, Math.max(20, 55 - i * 3))
        // Коллаборация «A & B» — добавляем и участников, но только если имя не матчится целиком.
        if (/[,&\/]|\bfeat\.?\b|\bft\.?\b|\bwith\b/i.test(name) && !sameArtist(name, q)) {
          for (const token of artistTokens(name)) addOnline(token, Math.max(18, 40 - i * 2))
        }
      })
    } catch (e) { console.error('artists online:', String((e && e.message) || e)) }
  }
  scored.sort((a, b) => b.score - a.score || b.lib - a.lib || b.count - a.count || a.name.localeCompare(b.name))
  return json(res, 200, { artists: scored.slice(0, limit).map(({ name, count }) => ({ name, count })), total: index.length })
}
if (url.pathname === '/onboarding/choice' && req.method === 'POST') {
  if (!originAllowed(req, url)) return json(res, 403, { error: 'forbidden' })
  let raw = ''
  req.on('data', (c) => { raw += c; if (raw.length > 16384) req.destroy() })
  req.on('end', () => {
    try {
      const input = JSON.parse(raw || '{}')
      const requestId = validTrace(input.requestId) ? input.requestId : undefined
      // hubCall повторяет POST после обрыва, в том числе после завершения анализа.
      if (requestId && globalThis.__onbJob?.requestId === requestId) {
        const job = globalThis.__onbJob
        return json(res, 200, { ok: true, pending: job.running, artists: job.artists, evidence: job.evidence, saved: job.saved })
      }
      const db = getCatalog()
      // Снимок центроидов выбранных кластеров: id k-means плавают при росте каталога.
      const tags = resolveChoiceTags(db, input)
      // «Мэдкид»/«Медкид» → madk1d, «Пошлая Моли» → Пошлая Молли: iTunes знает
      // артистов только под каноническими именами. Сводим написание сразу при
      // сохранении выбора, чтобы и профиль, и онлайн-радио искали одного и того же.
      let choiceInput = { clusterIds: Array.isArray(input.clusterIds) ? input.clusterIds.slice(0,5) : [], artists: Array.isArray(input.artists) ? [...new Set(input.artists.filter(a => typeof a === 'string' && a.trim()).map(canonicalArtist))].slice(0,32) : [], trackIds: input.trackIds, likedIds: input.likedIds, playlistIds: input.playlistIds, ...(tags.length ? { tags } : {}) }
      if (db && choiceInput.clusterIds.length) {
        try {
          const chosen = new Set(choiceInput.clusterIds.map(Number))
          const snaps = buildClusters(db, {})
            .filter((c) => chosen.has(c.id))
            .map((c) => ({ id: c.id, tracks: c.count, vec: c.vec }))
          if (snaps.length) choiceInput.clusterVecs = snaps
        } catch (e) { console.error('onboarding cluster snapshot:', String((e && e.message) || e)) }
      }
      const choice = choiceInput
      // Вкус из нескольких источников: артист может быть только в библиотеке/онлайне.
      // Эмбеддинги не держим в запросе — считаем фоном, интерфейс показывает прогресс.
      startOnboardingProfile(db, choice, requestId)
      return json(res, 200, { ok: true, pending: true, artists: 0, evidence: 0, saved: false })
    } catch (e) {
      return json(res, 400, { error: String((e && e.message) || e).slice(0, 200) })
    }
  })
  return
}


if (url.pathname === '/history') {
  const limit = Number(url.searchParams.get('limit') || 12)
  const list = readHistory().slice(0, limit)
  // Историю с пустой обложкой или превью добираем из каталога (в т.ч. старые записи без preview).
  const db = getCatalog()
  const results = db
    ? list.map((h) => {
      if (h.cover && h.preview) return h
      const cat = findByKey(db, h.artist, h.title)
      if (!cat) return h
      const next = { ...h }
      if (!next.cover && cat.cover_url) next.cover = cat.cover_url
      if (!next.preview && cat.preview_url) next.preview = cat.preview_url
      return next
    })
    : list
  return json(res, 200, { results: applyTrackCovers(results) })
}

/**
 * id услышанного: по catalogId, по ключу cat:NNN и по нормализованному artist|title.
 *
 * Решает ПОСЛЕДНЕЕ событие по треку, а не любое. Раньше хватало события «start»,
 * поэтому один скип на пятой секунде убирал трек из выдачи на две недели — хотя
 * профиль уже наказал его минусом за скип. Теперь скип трек не «услышанным» не
 * делает, а вернувшийся и дослушанный трек — делает.
 */
// Год трека по id каталога: кэш на прогон, потому что волна зовёт это на
// каждое событие истории. Без кэша это N запросов в SQLite на каждый /wave.
const catalogYearCache = (globalThis.__catalogYearCache ||= { at: 0, byId: null, byKey: null, stamp: '' })
function catalogYearMaps(db) {
  const now = Date.now()
  let stamp = ''
  try {
    const info = db.prepare('SELECT COUNT(*) AS n, COALESCE(MAX(id), 0) AS mx, COALESCE(SUM(release_year), 0) AS sy FROM tracks').get()
    stamp = info.n + ':' + info.mx + ':' + info.sy
  } catch { stamp = '' }
  // Пересобираем, только если каталог изменился или кэш старше 5 минут:
  // бэкфилл года идёт пачками, и каждый новый год должен подхватываться.
  if (catalogYearCache.byId && catalogYearCache.stamp === stamp && now - catalogYearCache.at < 5 * 60 * 1000) return catalogYearCache
  const byId = new Map()
  const byKey = new Map()
  try {
    for (const r of db.prepare('SELECT id, key, release_year FROM tracks WHERE release_year > 0').all()) {
      const y = Number(r.release_year) || 0
      if (!y) continue
      byId.set(Number(r.id), y)
      if (r.key) byKey.set(String(r.key), y)
    }
  } catch { /* пустой каталог */ }
  catalogYearCache.at = now
  catalogYearCache.stamp = stamp
  catalogYearCache.byId = byId
  catalogYearCache.byKey = byKey
  return catalogYearCache
}

function catalogYearOf(id) {
  const db = getCatalog()
  if (!db) return 0
  try { return catalogYearMaps(db).byId.get(Number(id)) || 0 } catch { return 0 }
}

function catalogYearOfKey(artist, title) {
  const db = getCatalog()
  if (!db) return 0
  try {
    const k = normalizeKey(artist, title)
    return catalogYearMaps(db).byKey.get(k) || 0
  } catch { return 0 }
}

function heardIds(db, events, days = 14) {
  const now = Date.now()
  let byKey = null
  const idOf = (ev) => {
    const cid = Number(ev.catalogId)
    if (Number.isFinite(cid) && cid > 0) return cid
    const k = String(ev.key || '')
    if (k.startsWith('cat:')) {
      const n = Number(k.slice(4))
      if (Number.isFinite(n) && n > 0) return n
    }
    if (!byKey) {
      byKey = new Map()
      try { for (const row of db.prepare('SELECT id, key FROM tracks').all()) byKey.set(row.key, row.id) } catch { byKey = new Map() }
    }
    return byKey.get(normalizeKey(ev.artist, ev.title)) || 0
  }
  // Дослушанное/лайкнутое в окне не возвращается из-за позднего скипа; см. wave-exclude.mjs.
  return heardIdsFromEvents(events, { now, days, resolveId: idOf })
}

function catalogItem(row) {
  const item = {
    id: 'cat:' + row.id,
    artist: row.artist || '',
    title: row.title || '',
    album: row.album || '',
    source: 'catalog',
    reason: row.reason || '',
    score: row.score || 0,
  }
  if (row.cover_url) item.cover = row.cover_url
  if (row.preview_url) item.preview = row.preview_url
  // Год выпуска: 0 — неизвестен, такое поле не отдаём вовсе.
  if (Number(row.release_year) > 0) item.year = Number(row.release_year)
  // Место в живом чарте: 0 — не тренд. Фронт показывает «в топе».
  if (Number(row.trend) > 0) item.trend = Number(row.trend)
  // «Почему этот трек»: rankCatalog уже собрал объяснение из косинуса,
  // тренда, языка и соседа по графу. Сборка элемента — единственное место,
  // где оно терялось: без этой строки фронт показывал только ярлык reason.
  if (row.why) item.why = row.why
  if (row.closeOpening) item.closeOpening = true
  if (Number(row.duration) > 0) item.duration = Number(row.duration)
  // Wave 2.0: к какому направлению/корзине относился показ — для /wave/quality.
  if (row.arm && typeof row.arm === 'object') item.arm = row.arm
  return item
}

// ── Свои треки для станций из плейлистов Яндекса слушателя ──────────────────

function readYmPoolDisk() {
  if (ymPoolMemory.diskTried) return
  ymPoolMemory.diskTried = true
  try {
    const raw = JSON.parse(fs.readFileSync(YM_POOL_FILE, 'utf8'))
    if (raw && raw.v === YM_POOL_V && Array.isArray(raw.tracks) && raw.tracks.length) {
      ymPoolMemory.tracks = raw.tracks
      ymPoolMemory.at = Number(raw.at) || 0
    }
  } catch { /* первого снимка ещё нет */ }
}

function ymCatalogGenres() {
  const map = new Map()
  try {
    const db = getCatalog()
    if (db) {
      for (const r of db.prepare('SELECT artist, title, genre, release_year FROM tracks').all()) {
        const y = Number(r.release_year) || 0
        if (r.genre || y) map.set(waveKeyOf(r.artist, r.title), { genre: r.genre || '', year: y >= 1900 && y <= 2100 ? y : 0 })
      }
    }
  } catch { /* жанр — бонус; без него отбор работает по названию и артисту */ }
  return map
}

function refreshYmPool() {
  if (ymPoolFlight.current) return ymPoolFlight.current
  ymPoolFlight.current = (async () => {
    if (!ymToken() || ymAuthState().state === 'expired') return ymPoolMemory.tracks || []
    const lists = await ymTasteLists()
    const genreByKey = ymCatalogGenres()
    const byId = new Map()
    // Плейлисты грузим параллельно: весь пул подхватывается за ~1–2 с и успевает
    // к первому ответу станции (бюджет ожидания пула — 3.5 с).
    const fetched = await Promise.all((Array.isArray(lists) ? lists : []).filter(l => l && l.url).map(async (l) => {
      try { return { l, r: await ymPlaylistTracks(l.url) } } catch { return null }
    }))
    const syncedLists = []
    for (const entry of fetched) {
      if (!entry) continue
      const { l, r } = entry
      const arr = Array.isArray(r) ? r : (r && Array.isArray(r.tracks) ? r.tracks : [])
      if (r && !Array.isArray(r) && r.sourceId && Array.isArray(r.tracks) && r.tracks.length) {
        syncedLists.push({ sourceId: r.sourceId, name: r.title || l.title, tracks: r.tracks })
      }
      for (const raw of arr) {
        const item = ymPoolTrackFromRaw(raw, l.title)
        if (!item) continue
        const existing = byId.get(item.id)
        if (existing) {
          if (l.title && !existing.lists.includes(l.title)) existing.lists.push(l.title)
          continue
        }
        const g = genreByKey.get(waveKeyOf(item.artist, item.title))
        if (g?.genre) item.genre = g.genre
        if (!item.year && g?.year) item.year = g.year
        byId.set(item.id, item)
      }
    }
    const tracks = [...byId.values()]
    Object.assign(ymPoolMemory, { at: Date.now(), tracks, diskTried: true })
    try {
      globalThis.__ymPlaylistSync = { at: Date.now(), ...syncYandexPlaylists(syncedLists) }
      globalThis.__catalogPlaylistsCache?.clear?.()
    } catch (e) {
      console.error('playlist sync:', String((e && e.message) || e).slice(0, 160))
    }
    try {
      const tmp = YM_POOL_FILE + '.tmp'
      fs.writeFileSync(tmp, JSON.stringify({ v: YM_POOL_V, at: ymPoolMemory.at, tracks }))
      fs.renameSync(tmp, YM_POOL_FILE)
    } catch { /* в памяти треки уже есть */ }
    return tracks
  })().finally(() => { ymPoolFlight.current = null })
  return ymPoolFlight.current
}

async function getYmPool(maxWaitMs = 3500) {
  readYmPoolDisk()
  if (ymPoolMemory.tracks && Date.now() - ymPoolMemory.at < YM_POOL_TTL) return ymPoolMemory.tracks
  if (ymPoolMemory.tracks && ymPoolMemory.tracks.length) {
    refreshYmPool().catch(() => {})
    return ymPoolMemory.tracks
  }
  try {
    let timer
    const timeout = new Promise((resolve) => {
      timer = setTimeout(() => resolve(ymPoolMemory.tracks || []), maxWaitMs)
      if (timer.unref) timer.unref()
    })
    const t = await Promise.race([refreshYmPool(), timeout])
    if (timer) clearTimeout(timer)
    return t || []
  } catch { return ymPoolMemory.tracks || [] }
}

// Дешёвые guard'ы до ymToken(): он читает и парсит файл токена синхронно.
function scheduleYmPoolWarm(delay = 8000) {
  if (testListen || ymPoolWarm.timer) return
  ymPoolWarm.timer = setTimeout(async () => {
    ymPoolWarm.timer = null
    ymPoolWarm.at = Date.now()
    if (ymToken() && ymAuthState().state !== 'expired') await refreshYmPool().catch(() => {})
    // Плейлисты в Яндексе меняются и после первого запуска — обновляем вкус.
    scheduleYmPoolWarm(30 * 60 * 1000)
  }, delay)
  if (ymPoolWarm.timer.unref) ymPoolWarm.timer.unref()
}
scheduleYmPoolWarm()

/**
 * События прослушивания, относящиеся к жанрам станции.
 * Общий профиль вкуса отвечает на «что мне нравится вообще», а внутри станции
 * нужен ответ на «что мне нравится в этом жанре»: иначе фонк-слушателю станция
 * Dance выдаст тех же артистов, что и волна, только отфильтрованных по жанру.
 */

/** Ответ волны из каталога или null, если каталога мало. */
/**
 * Граф похожих артистов с кэшем по mtime.
 *
 * Файл весит 1.5 МБ, а волна запрашивается часто — читать его на каждый
 * запрос нельзя. Перечитываем только когда файл реально изменился:
 * `catalog-graph.mjs` дописывает его отдельным прогоном.
 */
function artistGraph() {
  const GRAPH_CACHE = (globalThis.__artistGraph ||= { at: 0, graph: null })
  const file = path.join(DATA_DIR, 'artist-graph.json')
  try {
    const st = fs.statSync(file)
    if (GRAPH_CACHE.graph && GRAPH_CACHE.at === st.mtimeMs) return GRAPH_CACHE.graph
    const g = JSON.parse(fs.readFileSync(file, 'utf8'))
    GRAPH_CACHE.at = st.mtimeMs
    GRAPH_CACHE.graph = g && g.nodes ? g : null
    return GRAPH_CACHE.graph
  } catch { return null }
}

// ListenBrainz: бережное фоновое обогащение графа соседями из совместных прослушиваний.
// Не чаще раза в 10 минут, максимум 2 артиста за тик, пауза >=1.2 с между любыми запросами
// (MusicBrainz требует <=1 req/s), и только когда никто не слушает музыку прямо сейчас.
function scheduleListenBrainzEnrich() {
  const st = (globalThis.__lbEnrich ||= { at: 0, running: false })
  if (st.running || Date.now() - st.at < 10 * 60 * 1000) return
  st.at = Date.now()
  st.running = true
  setTimeout(async () => {
    try {
      if (Date.now() - (globalThis.__playbackAt || 0) < 30000) return
      const g = artistGraph()
      const baseGraph = g && g.nodes ? { ...g, nodes: { ...g.nodes } } : null
      if (!baseGraph) return
      const { events } = readListen()
      const profile = buildProfile(getCatalog(), eventsWithDislikes(events))
      const seeds = [...new Set((profile?.topArtists || []).map((a) => a?.name || a).filter(Boolean))].slice(0, 12)
      if (!seeds.length) return
      const cacheFile = path.join(DATA_DIR, 'lb-cache.json')
      const cache = loadJsonCache(cacheFile)
      const res = await enrichGraphFromListenBrainz(baseGraph, seeds, { cache, limit: 2, pauseMs: 1250, shouldPause: () => Date.now() - (globalThis.__playbackAt || 0) < 30000 })
      if (res.changed || Object.keys(cache).length) {
        const diskGraph = artistGraph()
        if (diskGraph) {
          for (const [k, node] of Object.entries(baseGraph.nodes)) {
            if (diskGraph.nodes[k]) diskGraph.nodes[k].related = node.related
            else diskGraph.nodes[k] = node
          }
          diskGraph.sources = [...new Set([...(diskGraph.sources || ['deezer']), 'listenbrainz'])]
          saveGraph(diskGraph, path.join(DATA_DIR, 'artist-graph.json'))
          globalThis.__artistGraph = { at: 0, graph: null }
        }
        writeJsonAtomic(cacheFile, cache)
      }
    } catch { /* сеть недоступна — следующая попытка через 10 минут */ } finally { st.running = false }
  }, 30000).unref()
}

const catalogStats = new WeakMap()
function statsFor(matrix) {
  if (!catalogStats.has(matrix)) catalogStats.set(matrix, {})
  return catalogStats.get(matrix)
}

function catalogWave(events, limit, seedParam, opts = {}) {
  const steps = catalogWaveSteps(events, limit, seedParam, opts)
  if (opts.backgroundRank) return runWaveSteps(steps)
  // Станции используют синхронный интерфейс.
  let step = steps.next()
  while (!step.done) step = steps.next()
  return step.value
}

async function runWaveSteps(steps) {
  for (;;) {
    const step = steps.next()
    if (step.done) return step.value
    // Дать циклу событий обработать Range и чтение файлов между фазами профиля.
    await new Promise(resolve => setImmediate(resolve))
  }
}

function* catalogWaveSteps(events, limit, seedParam, opts) {
  const db = getCatalog()
  if (!db) return null
  const withVectors = countWithVectors(db)
  if (withVectors < CATALOG_MIN) return null
  const seedId = Number(seedParam || 0)
  // Готовый вектор затравки (онлайн-трек) важнее id каталога.
  // tasteEvents — сузить историю до жанров станции; общий профиль остаётся prior.
  const tasteEvents = opts.tasteEvents && opts.tasteEvents.length ? opts.tasteEvents : events
  // Импорт вкуса из Яндекса — только для персональных/каталожных профилей:
  // в станциях и волне по треку вкус задаёт их собственная ось/затравка.
  const importedTaste = !opts.onboardingProfile && !seedId && !opts.seedVec && (!opts.tasteEvents || !opts.tasteEvents.length || opts.personalPolicy) ? readYandexTasteEvents() : []
  const profileEvents = importedTaste.length ? [...tasteEvents, ...importedTaste] : tasteEvents
  // Шаг «без профиля»: когда сигнала мало, детерминированная выборка каталога
  // лучше пустого ответа — rankCatalog(profile: null) это уже умеет.
  const noProfile = Boolean(opts.noProfile)
  // Затравка трека — не вкус: её не выбрасываем даже на шаге «без профиля».
  const onboarding = Boolean(opts.onboardingProfile)
  let profile = opts.onboardingProfile ? { ...opts.onboardingProfile, onboarding: true }
    : (opts.seedVec ? { vec: opts.seedVec, evidence: 1, topArtists: [] } : noProfile ? null : seedId ? profileFromSeed(db, seedId) : buildProfile(db, eventsWithDislikes(profileEvents), { libVectors: loadLibVectors(), seedVectors: seedVecs }))
  // Evidence поведения до примешивания онбординг-prior: по нему решаем, можно ли
  // доверить волну коллекции вместо истории. Раньше сравнивали с уже blended
  // evidence (prior + поведение), и порог 2× становился недостижимым.
  const behaviorEvidence = Number(profile?.evidence) || 0
  // A weak artist-only import may represent fewer recordings than the saved collection.
  // Use the confirmed collection recordings, not names or popularity, as the first-wave axis.
  const personalTaste = opts.personal && !noProfile && !seedId && !opts.seedVec
  const collection = onboarding || personalTaste ? currentPlaylistTaste(db) : null
  const collectionCovered = Boolean(collection && collection.matched >= 8 && collection.total > 0 &&
    collection.matched >= Math.ceil(collection.total * 0.1))
  const useCollectionAxis = Boolean(onboarding && collectionCovered && !profile.clusters && Number(profile.artists) > 0 &&
    collection.matched >= Math.max(8, 2 * profile.evidence) && collection.axis.some(x => x !== 0))
  if (useCollectionAxis) profile = { ...profile, vec: collection.axis, evidence: collection.matched }
  yield
  if (!onboarding && !noProfile && !seedId && !opts.seedVec && tasteEvents !== events) {
    // Своих событий в жанре может быть два-три: пока их мало, ведёт общий вкус.
    const global = buildProfile(db, eventsWithDislikes(events), { libVectors: loadLibVectors(), seedVectors: seedVecs })
    if (global && global.vec) profile = blendProfiles(global, profile)
  }
  let prior = null
  if (!onboarding && !noProfile && !seedId && !opts.seedVec) {
    // Онбординг — prior, поведение вытесняет его по мере evidence (3 трека не перебивают выбор).
    prior = readProfile(path.join(DATA_DIR, 'taste-onboarding.json'))
    if (!(prior && prior.vec)) {
      try {
        const choice = readChoice(path.join(DATA_DIR, 'onboarding.json'))
        if (choice && (choice.clusterIds?.length || choice.artists?.length || choice.trackIds?.length || choice.likedIds?.length || choice.playlistIds?.length)) {
          const onb = buildOnboardingProfile(db, choice)
          if (onb && onb.vec) prior = onb
        }
      } catch { /* нет онбординга — обычный путь */ }
    }
    // Холодный старт: у человека уже лежит музыка на диске, и её векторы посчитаны
    // по полному звуку, а не по 30-секундному превью. Это честнее плитки жанра —
    // замер: выбор «Кино» вёл к Тиму Белорусских и Gucci Mane при хардтекке на диске.
    // Работает и без выбора в онбординге: сама библиотека — уже сигнал вкуса.
    {
      // Только векторы треков, которые сейчас лежат на диске: кэш векторов
      // накопительный и хранит давно удалённое.
      const libVecs = loadLibVectors()
      const libNames = libraryFileNames()
      let namesHash = 2166136261
      for (const n of libNames) {
        for (let j = 0; j < n.length; j++) { namesHash ^= n.charCodeAt(j); namesHash = Math.imul(namesHash, 16777619) }
      }
      const matchKey = `${libVectorsBox.stamp}:${Object.keys(libVecs).length}:${libNames.length}:${namesHash >>> 0}`
      const matchCache = (globalThis.__libMatchCache ||= { key: '', value: null })
      if (matchCache.key !== matchKey) {
        matchCache.key = matchKey
        matchCache.value = matchLibraryFiles(libVecs, libNames)
      }
      const onDisk = matchCache.value || {}
      const seeded = coldStartPrior(onDisk, { choiceProfile: prior && prior.vec ? prior : null })
      if (seeded && seeded.vec) prior = seeded
    }
    if (prior && prior.vec) profile = blendProfiles(prior, profile)
  }
  // Несколько направлений вкуса: меломану один центроид даёт «среднее» по всем жанрам.
  let multi = useCollectionAxis ? playlistDirections(collection.anchors) : null
  if (!onboarding && !noProfile && !seedId && !opts.seedVec) {
    yield
    try {
      const built = buildProfiles(db, eventsWithDislikes(profileEvents), {
        libVectors: loadLibVectors(), seedVectors: seedVecs,
        // Wave 2.0: до 5 направлений, склейка ближе 0.84 (раньше 0.97 —
        // один жанр мог раздвоиться на две квоты), минимум 6% массы.
        ...(opts.personalPolicy ? { maxProfiles: 5, minShare: 0.06, mergeCos: 0.9 } : {}),
      })
      if (built && built.profiles && built.profiles.length > 1) multi = built.profiles
    } catch { /* не смогли — работаем одним профилем */ }
  }
  // Тренды: мягкая добавка к оценке. Вкус остаётся первым, «популярно сейчас»
  // лишь поднимает трек над соседями с почти таким же совпадением.
  // На шаге «без профиля» буста нет: там нет вкуса, с которым его складывать.
  let trends = null
  if (!onboarding && !noProfile && !opts.noTrends) {
    yield
    try { trends = liveTrends(db) } catch { trends = null }
  }
  // Язык: у персональной волны — мягкая добавка из истории профиля.
  // У волны по треку/плейлисту язык задаёт затравка: иначе русский сид в
  // англоязычном каталоге даёт англоязычную волну (замер QA: 20–33% русских).
  // При достаточном пуле того же языка передаём его фильтром ранжировщику
  // (см. rankOptions.langs ниже), остальные языки остаются мягким бустом.
  let langMults = null
  let langs = []
  let focusLang = ''
  let autoLangAllowTags = null
  let autoLangAllowArtists = null
  const seedLangFocus = opts.seedVec && opts.seedLang ? String(opts.seedLang).toLowerCase() : ''
  if (seedLangFocus) {
    try {
      const lp = new Map([[seedLangFocus, 1]])
      const matrix = matrixFor(db)
      const shares = statsFor(matrix).languages ??= catalogLangShares(matrix.meta)
      langMults = langMultipliers(lp, shares)
      langs = topLangs(lp, 3)
      const counts = statsFor(matrix).langCounts ??= (() => {
        const out = {}
        for (const row of matrix.meta) {
          const l = trackLang(row.artist, row.title)
          if (l) out[l] = (out[l] || 0) + 1
        }
        return out
      })()
      const visible = Number(opts.visible) || limit || 20
      // Фильтр только когда пула языка заведомо хватает на всю волну с запасом:
      // для редкого языка (десяток треков) остаётся мягкий буст, не пустота.
      if ((counts[seedLangFocus] || 0) >= Math.max(3 * visible, 60)) focusLang = seedLangFocus
    } catch { langMults = null; langs = [] }
  } else if (!onboarding && !noProfile && !opts.noLang) {
    try {
      const tasteEvents = eventsWithDislikes(events)
      const lp = langProfile(tasteEvents, eventWeight)
      // Сравниваем не с равномерностью, а с каталогом: человек хочет слышать язык
      // в своей доле, а каталог предлагает свою. Дефицит — и есть повод поднять.
      const matrix = matrixFor(db)
      const shares = statsFor(matrix).languages ??= catalogLangShares(matrix.meta)
      // Дизлайк языка опускает его ниже единицы — мягким штрафом, не фильтром.
      langMults = langMultipliers(lp, shares, { disliked: [...langDislikeSet(readDislikes())] })
      langs = topLangs(lp, 3)
      // Автоматически понятый язык: если человек слушает подавляюще один язык
      // (например, только русское), не пускаем в волну чужой вокал. Это не
      // настройка, а вывод из его же прослушиваний/лайков/скачиваний.
      // Стили, которые он реально дослушивает на другом языке (хардстайл,
      // фонк), остаются доступны как исключения.
      const automatic = dominantLang(lp)
      if (automatic) {
        const counts = statsFor(matrix).langCounts ??= (() => {
          const out = {}
          for (const row of matrix.meta) {
            const l = trackLang(row.artist, row.title)
            if (l) out[l] = (out[l] || 0) + 1
          }
          return out
        })()
        const visible = Number(opts.visible) || limit || 20
        if ((counts[automatic] || 0) >= Math.max(3 * visible, 60)) {
          focusLang = automatic
          const allow = positiveOtherTaste(tasteEvents, matrix.meta, automatic)
          autoLangAllowTags = allow.tags.size ? allow.tags : null
          autoLangAllowArtists = allow.artists.size ? allow.artists : null
        }
      }
    } catch { langMults = null; langs = [] }
  }
  // Год выпуска: диапазон, в котором человек слушает, — мягкая добавка.
  // Не фильтр и не полка по возрасту: возраст мы не знаем, а историю видим.
  // Пока событий с годом мало, yearMultipliers вернёт пустую карту и волна
  // работает ровно так же, как без года.
  let yearMults = null
  if (!onboarding && !noProfile) {
    yield
    try {
      // Проверка версии карт сканирует tracks. Для всего расчёта берём один снимок.
      const years = catalogYearMaps(db)
      const yearOfEvent = (ev) => {
        const cid = Number(ev && ev.catalogId)
        if (Number.isFinite(cid) && cid > 0) {
          const y = years.byId.get(cid)
          if (y) return y
        }
        // События без catalogId сверяем по ключу трека: у каталога ключ
        // artist|title нормализован, поэтому это дешёвая сверка по карте.
        return years.byKey.get(normalizeKey(ev && ev.artist, ev && ev.title)) || 0
      }
      const yp = yearProfile(eventsWithDislikes(events), eventWeight, yearOfEvent)
      const matrix = matrixFor(db)
      yearMults = yearMultipliers(yp, statsFor(matrix).years ??= catalogYearShares(matrix.meta))
      if (!yearMults.size) yearMults = null
    } catch { yearMults = null }
  }
  // Похожие артисты: тот же принцип — мягкая добавка, не фильтр. Граф знает
  // соседей любимых артистов из Deezer, и трек соседа почти наверняка в жанре,
  // но поднимать его выше собственного вкуса нельзя: у 76% артистов каталога
  // рёбер нет вообще, и жёсткий фильтр выкосил бы выдачу.
  // На шаге «без профиля» сигнала нет: там нет topArtists, от которых идти.
  let affinity = null
  if (!noProfile && !opts.noAffinity && profile && profile.topArtists && profile.topArtists.length) {
    try {
      const g = artistGraph()
      if (g) affinity = affinityMap(g, profile.topArtists)
    } catch { affinity = null }
  }
  // --- Что человеку нужно ПРЯМО СЕЙЧАС ---
  // Долгосрочный профиль усредняет вечер хардстайла и утро эмбиента в одну
  // точку, и эта точка не значит ничего. Сессия отвечает на другой вопрос:
  // куда человек идёт в последних двадцати треках. Вес сессии ограничен
  // SESSION_MAX_WEIGHT, поэтому «сейчас» уточняет вкус, а не переписывает его.
  let session = null
  if (!onboarding && !noProfile && !seedId && !opts.seedVec && !opts.noSession) {
    yield
    try {
      const sesNow = Date.now()
      const sesEvents = sessionEvents(events, sesNow)
      if (sesEvents.length) {
        const sesRows = sessionRows(db, sesEvents, { libVectors: loadLibVectors(), seedVectors: seedVecs, now: sesNow })
        session = sessionState(sesRows, sesNow)
        if (session && session.vec && session.weight > 0) {
          profile = blendSession(profile, session)
          // Многопрофильная ветка rankCatalog идёт мимо profile, поэтому сессию
          // примешиваем к каждому направлению отдельно. share и topArtists при
          // этом сохраняем: по share считаются квоты выдачи, и потерять его
          // значило бы раздать всем направлениям поровну.
          if (multi && multi.length && !opts.personalPolicy) {
            multi = multi.map((p) => {
              const blendedOne = blendSession(p, session)
              return blendedOne && blendedOne.vec ? { ...p, vec: blendedOne.vec } : p
            })
          }
        }
      }
    } catch (e) {
      // Сессия — уточнение, а не необходимость: без неё волна работает как раньше.
      console.error('session:', String((e && e.message) || e))
      session = null
    }
  }
  // A confirmed collection can guide the whole wave before listening history is reliable.
  // Keep its centered vectors separate from the raw vectors of the live profile.
  const usePersonalCollection = !onboarding && personalTaste && collectionCovered &&
    collection.matched >= (profile?.vec ? 8 : 1) && !prior?.clusters &&
    collection.matched >= 2 * behaviorEvidence && collection.axis.some(Boolean)
  if (usePersonalCollection) {
    profile = { ...profile, vec: collection.axis, evidence: collection.matched }
    // Wave 2.0: при накопленной истории слушания направления строятся по
    // реальным прослушиваниям, а не заменяются плейлист-кластерами. Плейлисты
    // остаются осью профиля и бонусом открытий; при слабой истории (онбординг,
    // новый профиль) коллекция по-прежнему ведёт волну.
    const keepListening = Boolean(opts.personalPolicy && behaviorEvidence >= 8 && Array.isArray(multi) && multi.length > 1)
    if (!keepListening) multi = playlistDirections(collection.anchors)
    prior = null
  }
  // Коллекция могла перезаписать профиль и направления уже после сессии —
  // возвращаем «сейчас» поверх выбранной оси, иначе вечерний контекст терялся.
  if (usePersonalCollection && session && session.vec && session.weight > 0) {
    profile = blendSession(profile, session)
    if (!opts.personalPolicy && multi && multi.length) {
      multi = multi.map((p) => {
        const blendedOne = blendSession(p, session)
        return blendedOne && blendedOne.vec ? { ...p, vec: blendedOne.vec } : p
      })
    }
  }
  // Wave 2.0: сессия по фактическому прослушиванию (частичное принятие,
  // быстрые скипы отдельно) — не путать со старым sessionState выше.
  let policySes = null
  if (opts.personalPolicy && !onboarding && !noProfile && !seedId && !opts.seedVec && !opts.noSession) {
    yield
    try {
      const pNow = Date.now()
      const pEvents = sessionEvents(events, pNow)
      if (pEvents.length) {
        const pRows = policySessionRows(db, pEvents, { libVectors: loadLibVectors(), seedVectors: seedVecs, now: pNow })
        const likedKeys = new Set(events
          .filter((e) => e && e.type === 'like' && !e.preview && !e.technical)
          .map((e) => trackKey(e.artist, e.title)))
        policySes = policySession(pRows, { now: pNow, likedKeys })
      }
    } catch (e) {
      console.error('policy-session:', String((e && e.message) || e))
      policySes = null
    }
  }
  const tasteGuarded = Boolean(personalTaste && profile?.vec?.length === matrixFor(db).dim &&
    profile.vec.every(Number.isFinite) && profile.vec.some(Boolean))
  // onlyNew — не повторять ничего из истории; иначе не повторять за последние 14 дней.
  const personalNow = Date.now()
  const rankFeedback = !onboarding && !noProfile ? feedbackEvents(events, personalNow, false) : null
  const penaltyFactor = opts.personal ? 1 : 0.5
  const scaledPenalties = (map) => penaltyFactor === 1 ? map : new Map([...map].map(([k, v]) => [k, v * penaltyFactor]))
  const rankOptions = {
    profile, profiles: multi, prior, limit, visible: opts.visible, excluded: opts.excluded,
    closeStart: noProfile ? 0 : opts.closeStart,
    versionTaste: onboarding || noProfile ? null : opts.versionTaste,
    // Keep the same minimum fit even when the cold import fell back to artist vectors.
    minSimilarity: onboarding ? 0.2 : null,
    tasteGuard: tasteGuarded,
    playlistBonus: collection ? discoveryBonus(collection,matrixFor(db),onboarding ? [] : events,true) : null,
    trends, trendBoost: trends && trends.size ? 0.05 : 0,
    langMults,
    // Диапазон лет — только как мягкая добавка, без фильтра по году.
    yearMults,
    affinity,
    // В личной волне штраф полный, у станций — половинный: жанр важнее усталости,
    // но игнорировать её совсем (как раньше) не стоит.
    skipPenalties: rankFeedback ? scaledPenalties(skipPenalties(events, personalNow, {}, rankFeedback)) : null,
    artistFatigue: rankFeedback ? scaledPenalties(artistFatigue(events, personalNow, rankFeedback)) : null,
    artistTuning: opts.artistTuning || artistTuningMap(readArtistTuning()),
    tasteFilter: opts.tasteFilter || null,
    artistCooldown: opts.artistCooldown || null,
    // heardDays: 14 по умолчанию, 7 и null — ступени ослабления фильтра услышанного.
    // days=null исключает всю историю; days=0 оставляет только дизлайки.
    excludeIds: (() => {
      const heard = heardIds(db, opts.heardEvents ?? events, opts.onlyNew ? null : (opts.heardDays === undefined ? 14 : opts.heardDays))
      if (collection?.recordings.size) {
        for (const row of matrixFor(db).meta) if (collection.recordings.has(playlistTrackKey(row))) heard.add(row.id)
      }
      // extraExclude — не «услышано», а «не для этой станции»: край оси у
      // «Спокойного». Сливаем здесь, чтобы не плодить второй фильтр.
      if (!opts.extraExclude || !opts.extraExclude.size) return heard
      const merged = new Set(heard)
      for (const id of opts.extraExclude) merged.add(id)
      return merged
    })(),
    genres: opts.genres || null,
    // Ось станции уже в центрированном пространстве — см. rankCatalog.
    seedCentered: useCollectionAxis || usePersonalCollection || Boolean(opts.seedCentered),
    // Темп: только у станций-занятий, которым важно «быстрее / медленнее».
    // Не фильтр, а мягкая добавка — почему именно так, см. TEMPO_BONUS_MAX.
    tempoMults: opts.tempoTarget ? (() => {
      const m = new Map(tempoMap())
      m.target = Number(opts.tempoTarget) || 120
      return m
    })() : null,
    // Станциям-занятиям темп нужен фильтром, а не только бонусом: замер
    // 2026-12-06 показал 7 медленных треков из 18 в «Для тренировки».
    // TEMPO_BONUS_MAX не меняется — это отдельный механизм, как жанры и эры.
    tempoRange: opts.tempoTarget ? TEMPO_FILTER_BPM : 0,
    // Абсолютная нижняя граница: без неё октавное свёртывание пропускало
    // спокойные 60 BPM в «Для тренировки» как «120 при удвоении». Замер
    // 2026-12-11: 20 % выдачи, p10 темпа 84 при цели 150. Граница — та же,
    // что у стенда (tools/stations-spec.mjs → tempoBand).
    tempoMinBpm: opts.tempoTarget ? tempoBand({ tempo: opts.tempoTarget }).minBpm : 0,
    // Ядро жанров станции: поднимает Hardcore/Techno над свалкой Dance/Electronic.
    // Без него большой жанр вытесняет маленький — замер 2026-12-11.
    coreGenres: opts.coreGenres || null,
    // Язык — фильтр у станции и у волны по затравке (если пула хватает);
    // в персональной волне остаётся мягкой добавкой.
    langs: opts.langs || focusLang || null,
    langAllowTags: opts.langAllowTags || autoLangAllowTags,
    langAllowArtists: opts.langAllowArtists || autoLangAllowArtists,
    // Год выпуска — фильтр только у станции эр; в волне его нет вообще,
    // иначе «90-е» незаметно выкосили бы весь каталог.
    yearFrom: opts.yearFrom || null,
    yearTo: opts.yearTo || null,
    // Если сессия промахнулась (почти всё пролистано), расширяем поиск:
    // повторять ту же выдачу бессмысленно. Доля отказов даёт добавку к новизне,
    // но не больше половины шкалы — вкус остаётся главным голосом.
    novelty: Math.min(1, Math.max(0, (Number(opts.novelty) || 0)
      + (session && session.explore > 0 ? session.explore * 0.5 : 0))),
    // Соль: при новизне 0% выдача была детерминированной и «Обновить» возвращало
    // ровно те же треки. Разные соли — разные наборы, та же соль — воспроизводимо.
    salt: Number(opts.salt) || 0,
    // Артиста, которого дважды быстро пролистали за сессию, не предлагаем до её
    // конца. Это «не сейчас», а не «навсегда»: в долгосрочный вкус бан не идёт.
    banArtists: session && session.bannedArtists && session.bannedArtists.size ? session.bannedArtists : null,
  }
  // Wave 2.0: явные квоты кластеров/сессии/исследования + Thompson на
  // кластеры. Работает только для готовой персональной волны; станции, сид,
  // онбординг и «без профиля» идут прежним путём.
  if (opts.personalPolicy && !onboarding && !noProfile && !seedId && !opts.seedVec &&
      profile?.vec && multi && multi.length > 1) {
    let avoidVec = policySes && policySes.avoidVec ? policySes.avoidVec : null
    if (!avoidVec) {
      try {
        const liked = new Set(events
          .filter((e) => e && e.type === 'like' && !e.preview && !e.technical)
          .map((e) => trackKey(e.artist, e.title)))
        const skips = events.filter((e) => {
          if (!e || e.type !== 'skip' || e.preview || e.technical) return false
          if (personalNow - (Number(e.ts) || personalNow) > 21 * 86400000) return false
          const k = trackKey(e.artist, e.title)
          if (liked.has(k)) return false
          const ratio = playedRatio(e)
          return ratio != null && ratio < 0.2
        })
        if (skips.length >= 2) {
          const p = buildProfile(db, skips.map((e) => ({ ...e, type: 'like' })), {
            libVectors: loadLibVectors(), seedVectors: seedVecs, now: personalNow,
          })
          if (p && p.vec) avoidVec = p.vec
        }
      } catch { avoidVec = null }
    }
    const policyLimit = Math.min(50, Math.max(1, Number(opts.visible) || Number(limit) || 24))
    const ranked = rankPolicyWave({
      db, baseOptions: rankOptions, clusters: multi, session: policySes, avoidVec,
      state: waveStore.state, salt: Number(opts.salt) || 0,
      novelty: rankOptions.novelty, limit: policyLimit, now: personalNow,
    })
    return finishWave(ranked.rows, ranked.tasteWindows || [], ranked.summary)
  }
  if (opts.backgroundRank) return rankWaveAsync(matrixFor(db), rankOptions).then(({ rows, tasteWindows }) => finishWave(rows, tasteWindows))
  return finishWave(rankCatalog(db, rankOptions))

  function finishWave(rows, windows = [], policy = null) {
    const result = waveResult(rows, profile, seedId, langs, session)
    const extra = policy ? { policy } : {}
    if (!tasteGuarded) return result ? { ...result, ...extra } : (policy ? { results: [], source: 'catalog', ...extra } : result)
    return { ...(result || { results: [], source: 'catalog' }), ...extra, tasteGuarded, taste: { windows, saved: collection?.recordings } }
  }
}

function waveResult(rows, profile, seedId, langs, session) {
  if (!rows.length) return null
  const evidence = profile ? profile.evidence : 0
  return {
    results: rows.map(catalogItem),
    // Готовность — не «есть хоть какой-то вектор», а «набралось достаточно сигнала».
    ready: Boolean(profile && profile.vec) && (profile.onboarding === true || evidence >= READY_EVIDENCE),
    evidence,
    threshold: READY_EVIDENCE,
    source: 'catalog',
    seed: seedId || null,
    // Главные языки профиля: [{lang, label, share}]. Пусто — сигнала ещё нет.
    langs,
    // Сводка сессии: что система думает о «прямо сейчас». null — сессии нет.
    session: session && session.vec
      ? {
        active: session.active,
        weight: session.weight,
        coherence: session.coherence,
        accepted: session.accepted,
        quickSkips: session.quickSkips,
        steered: session.steered,
        banned: [...session.bannedArtists],
      }
      : null,
  }
}

// Wave по локальным векторам и истории: Яндекс в рекомендациях больше не участвует.
// Роут стоит после Navidrome-хелперов: localItem берёт songId/обложку из карты библиотеки.
// Настройки для фронта: адрес Navidrome и доступ. Пароль живёт в data/config.json,
// а не в бандле приложения — иначе он виден любому, кто откроет исходники.
// Мастер первого запуска: запись настроек. Атомарно — при ошибке файл не трогается.
if (url.pathname === '/config' && req.method === 'POST') {
  let body = null
  try { body = await readJsonBody(req) } catch { return json(res, 400, { ok: false, error: 'битый JSON' }) }
  const applied = applyConfigPatch(body)
  if (!applied.ok) return json(res, 400, { ok: false, error: applied.error, field: applied.field || '' })
  // C — один объект на весь файл, ссылки на него живые: Object.assign подхватывает
  // новые настройки без перезапуска хаба. Пути (ffmpeg/python) читаются через
  // audioCacheDir()/pyBin(), поэтому тоже не требуют рестарта.
  Object.assign(C, cfg({ reload: true }))
  // Проверяем Navidrome новыми учётками: смысл мастера — чтобы связь заработала.
  let navidrome = { ok: false, error: 'не проверено' }
  try {
    const j = await ndRestJson(C.navidrome.base, C.navidrome.query, '/ping?')
    const sr = j && j['subsonic-response']
    navidrome = sr ? { ok: sr.status !== 'failed', error: sr.status === 'failed' ? String(sr.error && sr.error.message || 'ошибка сервера') : '' } : { ok: false, error: 'ответ без subsonic-response' }
  } catch (e) {
    navidrome = { ok: false, error: String((e && e.message) || e).slice(0, 160) }
  }
  return json(res, 200, { ok: true, written: applied.written, missing: C.missing, suggest: C.suggest, navidrome })
}

if (url.pathname === '/config') {
  // Пароль Navidrome отдаём только своему Origin.
  //
  // Фронту он нужен: прямой доступ к Subsonic идёт из браузера
  // (web/src/api.ts → CREDS). Но ответ уходит с `Access-Control-Allow-Origin: *`,
  // поэтому без проверки пароль читала любая открытая страница, дёрнув
  // http://127.0.0.1:4540/config. Проверка Origin пропускает webview Tauri,
  // dev-сервер на loopback и запросы без Origin (curl, Rust-команды).
  //
  // Остальное (missing, suggest, пути) не секрет и отдаётся всем: иначе мастер
  // первого запуска зависел бы от того, какой Origin пришлёт webview.
  const ownOrigin = originAllowed(req, url)
  return json(res, 200, {
    navidrome: {
      base: C.navidrome.base,
      user: C.navidrome.user,
      password: ownOrigin ? C.navidrome.password : '',
      client: C.navidrome.client,
      version: C.navidrome.version,
    },
    // Чего не хватает для полноценной работы — мастер первого запуска.
    missing: C.missing,
    // Что стоит уточнить, но что не мешает закрыть мастер (папка пустая).
    suggest: C.suggest,
    library: C.paths.library,
    // Уже найденные пути: мастер показывает их в полях, а не заставляет вбивать руками.
    paths: {
      library: C.paths.library,
      ffmpeg: C.paths.ffmpeg,
      ffprobe: C.paths.ffprobe,
      python: C.paths.python,
    },
  })
}

// --- Источники: какие отвечают прямо сейчас ---
// Приложение НЕ спрашивает «включён ли VPN/zapret» и не даёт советов: оно
// показывает факт — какой источник отвечает и с какой задержкой. Решение,
// чем ходить в сеть, остаётся за пользователем.
// Проба кэшируется на 10 минут: дёргать её на каждый трек нельзя, это лишние
// запросы к тем же серверам, которые нас же и ограничивают.
const sourceProbe = (globalThis.__sourceProbe ||= createProbeCache())

if (url.pathname === '/sources') {
  const force = url.searchParams.get('refresh') === '1'
  try {
    const snap = await sourceProbe.get({ force })
    const probes = (snap.probes || []).map((p) => {
      const meta = SOURCES.find((s) => s.id === p.id) || {}
      return {
        id: p.id,
        name: p.name,
        ok: p.ok,
        status: p.status,
        ms: p.ms,
        slow: p.slow,
        error: p.error,
        format: meta.format || '',
        needsToken: !!meta.needsToken,
        note: meta.note || '',
      }
    })
    const alive = probes.filter((p) => p.ok).length
    return json(res, 200, {
      at: snap.at,
      order: snap.order,
      probes,
      // Готовый текст для интерфейса: без советов и без слов «VPN».
      summary: alive === 0
        ? 'Ни один источник не отвечает'
        : (probes[0] && probes[0].ok ? probes[0].name : 'часть источников недоступна') + ': ' + alive + ' из ' + probes.length,
      youtubeOk: !!(probes.find((p) => p.id === 'youtube') || {}).ok,
    })
  } catch (e) {
    return json(res, 500, { error: String((e && e.message) || e).slice(0, 200) })
  }
}

// Замер скорости отдачи конкретного URL: отличает «источник заблокирован» от
// «источник замедлен». Нужен только диагностике, в обычном воспроизведении
// не используется — лишний трафик.
if (url.pathname === '/sources/speed') {
  const u = url.searchParams.get('u') || ''
  if (!/^https:\/\//i.test(u)) return json(res, 400, { error: 'нужен http(s)-url' })
  try {
    const r = await sampleSpeed(u)
    return json(res, 200, { ...r, thresholdKbps: SLOW_KBPS })
  } catch (e) {
    return json(res, 500, { error: String((e && e.message) || e).slice(0, 200) })
  }
}

if (url.pathname === '/perf') {
  const db = getCatalog()
  const tracks = db ? Number(db.prepare('SELECT COUNT(*) AS n FROM tracks').get().n) : 0
  const vectors = db ? Number(db.prepare('SELECT COUNT(*) AS n FROM vectors').get().n) : 0
  const resolveEntries = Object.keys((() => { try { return JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'yt-resolve.json'), 'utf8')) } catch { return {} } })()).length
  const cacheStat = audioCacheStats()
  const mem = process.memoryUsage()
  return json(res, 200, {
    timings: perf.snapshot(),
    catalog: { tracks, vectors },
    vectorsInMemory: humanBytes(matrixBytes(vectors)),
    caches: {
      search: typeof searchCache !== 'undefined' ? searchCache.size : null,
      ytUrls: ytUrlCache.size,
      ytResolves: resolveEntries,
      audioFiles: cacheStat.files,
      audioSize: humanBytes(cacheStat.bytes),
      // Сколько разрешено держать на диске и сколько занято в процентах —
      // чтобы UI мог показать «кэш 1.2 из 3 ГБ», а не молчать.
      audioCap: humanBytes(cacheStat.capBytes),
      audioCapMb: cacheStat.capMb,
      audioUsedPct: cacheStat.capBytes ? Math.round((cacheStat.bytes / cacheStat.capBytes) * 100) : 0,
    },
    memory: { rss: humanBytes(mem.rss), heap: humanBytes(mem.heapUsed) },
    embedderPaused: Boolean(globalThis.__embedderPaused),
    playlistWarm: (() => {
      const w = globalThis.__plWarm
      return w ? { running: w.running, current: w.current, done: w.done, failed: w.failed, queued: w.queue.slice() } : null
    })(),
    uptimeSec: Math.round(process.uptime()),
  })
}

/**
 * Вектор трека «по требованию»: каталог -> кэш -> SoundCloud -> превью Deezer/iTunes -> эмбеддер.
 *
 * Про «один вектор»: вектор вкуса (профиль) действительно ОДИН — он считается из истории.
 * А здесь речь про вектор ТРЕКА: у каждого трека свой отпечаток, без него нельзя
 * посчитать похожесть. У 4705 каталожных треков они уже посчитаны, у трека из
 * SoundCloud — нет, поэтому считаем на месте и запоминаем в seed-vectors.json.
 *
 * scUrl идёт раньше превью: у SC-трека есть настоящий звук, а превью по artist+title
 * может найти совсем другую версию (или не найти ничего).
 */
async function resolveSeedVector(artist, title, opts = {}) {
  // Один и тот же трек могут одновременно просить волна, прогрев и соседний
  // запрос: не эмбеддим его повторно, ждём общий промис.
  if (!opts.background) globalThis.__seedForegroundAt = Date.now()
  const key = normalizeKey(artist, title) + '|' + (opts.background ? 'b' : 'f')
  const inflight = (globalThis.__seedInflight ||= new Map())
  const existing = inflight.get(key)
  if (existing) return existing
  const task = resolveSeedVectorNow(artist, title, opts)
  inflight.set(key, task)
  try { return await task } finally { if (inflight.get(key) === task) inflight.delete(key) }
}

async function resolveSeedVectorNow(artist, title, opts = {}) {
  const scUrl = String(opts.scUrl || '').trim()
  const key = normalizeKey(artist, title);
  const db = getCatalog()
  const row = db ? findByKey(db, artist, title) : null
  if (row) {
    const vec = getVector(db, row.id)
    if (vec) return { vec: Array.from(vec), source: 'catalog', cached: false }
  }
  const memo = seedVecs[key]
  if (memo && memo.vec) return { vec: memo.vec, source: memo.source, cached: true }

  // SoundCloud: звук уже есть — качаем через собственный /sc-audio и эмбеддим.
  if (scUrl) {
    try {
      const vec = await embedFromUrl('http://127.0.0.1:' + PORT + '/sc-audio?u=' + encodeURIComponent(scUrl), 'soundcloud', { background: opts.background })
      rememberSeedVec(key, vec, 'sc', 'soundcloud', artist, title)
      return { vec, source: 'soundcloud', cached: false }
    } catch { /* SC не отдал — падаем на превью ниже */ }
  }

  const wantDur = Number(opts.duration) || 0
  let preview = ''
  let src = ''
  try {
    const dz = await deezerSearch((artist + ' ' + title).trim(), 5)
    const hit = pickMatchingPreview(dz, { artist, title, duration: wantDur })
    if (hit) { preview = hit.preview; src = 'deezer' }
  } catch { /* нет Deezer — пробуем iTunes */ }
  if (!preview) {
    const it = await itunesSearch((artist + ' ' + title).trim(), 5)
    const hit = pickMatchingPreview(it, { artist, title, duration: wantDur })
    if (hit) { preview = hit.preview; src = 'itunes' }
  }
  if (!preview) {
    // Превью Deezer/iTunes нет (редкий или андеграунд-трек) — ищем звук на
    // SoundCloud и считаем вектор по нему. Иначе «волна по треку» честно
    // отказывала как раз для тех треков, для которых она нужнее всего.
    // Подбор мягче доставки (scMatchSeed): slowed/sped того же релиза годится.
    try {
      // Фон (прогрев плейлиста) не начинает поиск и скачивание SC, пока идёт
      // пользовательский запрос или воспроизведение: иначе холодный сид делит
      // сеть и эмбеддер с фоновым прогревом и ждёт в разы дольше.
      if (opts.background && (globalThis.__embedderPaused || (globalThis.__embedForegroundInFlight || 0) > 0 ||
          Date.now() - (globalThis.__seedForegroundAt || 0) < 8000)) {
        throw new Error('фон уступает воспроизведению')
      }
      // Если резерв SoundCloud уже признан больным (серия таймаутов в доставке),
      // не тратим на него время в каждом холодном сиде и фоновом прогреве.
      // Через globalThis: ранний запрос во время старта модуля может прийти
      // до объявления scHealth ниже и словить TDZ.
      const health = globalThis.__scHealth
      if (health && typeof health.paused === 'function' && health.paused()) return null
      const q = (artist + ' ' + title.replace(/[([{][^\])}]*[)\]}]/g, ' ')).replace(/\s*[&]\s*/g, ' ')
        .replace(/\s+/g, ' ').trim()
      const items = await scSearch(q, 8, SC_FALLBACK_BUDGET_MS)
      const hit = scMatchSeed(items, artist, title)
      if (hit && hit.url) {
        // Первые 30 с вместо полного трека: на CPU это ~3 с против 20–40 с,
        // а для жанра/тембра отрывка достаточно (как у превью 30 с).
        // __hubPort — фактический порт в тестовом режиме (PORT=0, слушает ОС).
        const clip = 'http://127.0.0.1:' + (globalThis.__hubPort || PORT) + '/sc-clip?u=' + encodeURIComponent(hit.url) + '&d=30'
        const vec = await embedFromUrl(clip, 'soundcloud', { background: opts.background })
        rememberSeedVec(key, vec, 'sc', 'soundcloud', artist, title)
        return { vec, source: 'soundcloud', cached: false }
      }
    } catch (e) {
      // SoundCloud не помог — ниже честный отказ, как раньше.
      console.error('[wave] seed vector: SC-фолбэк «' + artist + ' — ' + title + '»: ' + String((e && e.message) || e))
    }
    return null
  }

  // Эмбеддер не ходит по TLS к CDN напрямую: превью отдаём через собственный прокси.
  const proxied = 'http://127.0.0.1:' + PORT + '/audio?u=' + encodeURIComponent(preview)
  const vec = await embedFromUrl(proxied, src, { background: opts.background })
  rememberSeedVec(key, vec, 'preview', src, artist, title)
  return { vec, source: src, cached: false }
}

/**
 * Один вызов эмбеддера по локальному URL (прокси /audio или /sc-audio).
 * Вынесено из resolveSeedVector, потому что источников звука теперь два.
 */
async function embedFromUrl(url, srcTag, opts = {}) {
  const background = Boolean(opts.background)
  // Держим блокировку на оба запроса (resume → embed): фоновый таймер паузы
  // не вклинится между ними и не получит 503.
  return withEmbedderLock(async () => {
    globalThis.__embedInFlight = (globalThis.__embedInFlight || 0) + 1
    if (!background) {
      // Пользовательский эмбедд может идти дольше 8 с (холодный SC-фолбэк:
      // скачивание + отрывок). Пока он в полёте, фон обязан ждать, даже если
      // метка свежести уже устарела.
      globalThis.__seedForegroundAt = Date.now()
      globalThis.__embedForegroundInFlight = (globalThis.__embedForegroundInFlight || 0) + 1
    }
    try {
      if (background) {
        // Фон не спорит с воспроизведением: пока эмбеддер на паузе (её ставит
        // syncEmbedderPause на пик старта трека), просто уступаем и повторим позже.
        if (globalThis.__embedderPaused || (globalThis.__embedForegroundInFlight || 0) > 0 ||
            Date.now() - (globalThis.__seedForegroundAt || 0) < 5000) {
          throw new Error('фон уступает воспроизведению')
        }
      } else {
        // Это действие пользователя, а не фон: снимаем паузу, иначе /embed ответит 503.
        try {
          const rr = await fetch(EMBED_URL + '/resume', { method: 'POST', signal: AbortSignal.timeout(3000) })
          if (rr.ok) globalThis.__embedderPaused = false
        } catch { /* эмбеддер не поднят */ }
      }
      const er = await fetch(EMBED_URL + '/embed', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url }),
        signal: AbortSignal.timeout(180000),
      })
      if (!er.ok) throw new Error('эмбеддер: ' + er.status + ' (' + srcTag + ')')
      const body = await er.json()
      if (!Array.isArray(body.vec) || !body.vec.length) throw new Error('пустой вектор')
      return body.vec
    } finally {
      if (!background) globalThis.__embedForegroundInFlight = Math.max(0, (globalThis.__embedForegroundInFlight || 1) - 1)
      globalThis.__embedInFlight = Math.max(0, (globalThis.__embedInFlight || 1) - 1)
    }
  })
}

/**
 * Фоновый прогрев векторов треков плейлиста.
 *
 * Зачем: волна по плейлисту берёт средний вектор его треков, а без вектора
 * трек не виден ранжировщику. Импорт большого плейлиста из Яндекса давал
 * 2–3% покрытия, и волна строилась по случайным знакомым трекам. Теперь
 * после импорта (и при старте/открытии волны по плейлисту) один фоновый
 * работник добирает недостающие векторы, уступая место воспроизведению,
 * засеву и росту каталога. Ничего не блокирует: сеть и эмбеддер идут
 * последовательно, результат ложится в seed-vectors.json (rememberSeedVec).
 */
function playlistWarmState() {
  return (globalThis.__plWarm ||= { queue: [], queued: new Set(), running: false, current: '', done: 0, failed: 0, skipped: new Set() })
}

function schedulePlaylistWarm(playlistId) {
  if (!playlistId) return
  if (testListen && !process.env.MANGO_PLAYLIST_WARM) return
  const st = playlistWarmState()
  if (st.current === playlistId || st.queued.has(playlistId)) return
  st.queued.add(playlistId)
  st.queue.push(playlistId)
  if (!st.running) playlistWarmLoop()
}

/**
 * Точка входа для запросов, дошедших до конца тела handle: только там уже
 * инициализированы локальные состояния (seedVecs, GROW, TREND и т.д.), на
 * которые опирается фоновый работник. Импорт плейлиста лишь кладёт id в
 * __plWarmPending, а фактический запуск делает ближайший /wave, /wave-playlist
 * или /stations. Заодно один раз в процессе ставится общий таймер прогрева
 * всех импортированных плейлистов.
 */
function kickPlaylistWarm(playlistId) {
  try {
    const pending = globalThis.__plWarmPending
    if (pending && pending.size) {
      for (const id of [...pending]) schedulePlaylistWarm(id)
      pending.clear()
    }
  } catch { /* не критично */ }
  if (playlistId) schedulePlaylistWarm(playlistId)
  if (!globalThis.__plWarmAll) {
    globalThis.__plWarmAll = 1
    setTimeout(function autoPlaylistWarmTick() {
      try {
        for (const pl of listCatalogPlaylists()) {
          if (pl && pl.id && (pl.tracks || []).length) schedulePlaylistWarm(pl.id)
        }
      } catch { /* плейлистов нет — нечего греть */ }
    }, testListen ? 300 : 25 * 1000).unref()
  }
}

async function playlistWarmLoop() {
  const st = playlistWarmState()
  if (st.running) return
  st.running = true
  try {
    while (st.queue.length) {
      const plId = st.queue.shift()
      st.queued.delete(plId)
      st.current = plId
      let tracks = []
      try {
        const pl = getCatalogPlaylist(plId)
        tracks = (pl && Array.isArray(pl.tracks)) ? pl.tracks : []
      } catch { tracks = [] }
      if (!tracks.length) continue
      // Без живого эмбеддера греть нечего; следующий триггер попробует снова.
      let alive = false
      try {
        const r = await fetch(EMBED_URL + '/healthz', { signal: AbortSignal.timeout(1500) })
        alive = r.ok
      } catch { alive = false }
      if (!alive) break
      let delayed = false
      for (const t of tracks) {
        if (!t || !t.title) continue
        const artist = String(t.artist || '')
        const title = String(t.title || '')
        const key = normalizeKey(artist, title)
        if (st.skipped.has(key)) continue
        const db = getCatalog()
        const row = db ? findByKey(db, artist, title) : null
        if (row && getVector(db, row.id)) continue
        if (seedVecs[key] && seedVecs[key].vec) continue
        // Уступаем воспроизведению, засеву и другим тяжёлым фоновым задачам.
        let waits = 0
        while (globalThis.__embedderPaused || (globalThis.__embedForegroundInFlight || 0) > 0 ||
               Date.now() - (globalThis.__seedForegroundAt || 0) < 8000 ||
               GROW.running || TREND.running || publicSeed().running) {
          if (++waits > 90) break
          await new Promise((r) => setTimeout(r, 2000))
        }
        if (globalThis.__embedderPaused || (globalThis.__embedForegroundInFlight || 0) > 0 ||
            Date.now() - (globalThis.__seedForegroundAt || 0) < 8000) {
          // Человек всё ещё слушает — оставляем плейлист в очереди до следующего раза.
          st.queued.add(plId)
          st.queue.push(plId)
          delayed = true
          setTimeout(() => { try { if (!playlistWarmState().running) playlistWarmLoop() } catch { /* не критично */ } }, testListen ? 500 : 3000).unref()
          break
        }
        try {
          const hit = await resolveSeedVector(artist, title, { background: true, duration: Number(t.duration) || 0 })
          if (hit && hit.vec) st.done += 1
          else { st.failed += 1; st.skipped.add(key) }
        } catch (e) {
          const msg = String((e && e.message) || e)
          if (/503|пауз|уступа/.test(msg)) {
            // Эмбеддер занят воспроизведением — вернём плейлист в очередь.
            st.queued.add(plId)
            st.queue.push(plId)
            delayed = true
            setTimeout(() => { try { if (!playlistWarmState().running) playlistWarmLoop() } catch { /* не критично */ } }, testListen ? 500 : 3000).unref()
            break
          }
          // Сеть/недоступный источник: трек не помечаем безнадёжным, попробуем в другой раз.
          st.failed += 1
        }
        await new Promise((r) => setTimeout(r, 180))
      }
      if (delayed) break
    }
  } finally {
    st.running = false
    st.current = ''
  }
}

if (url.pathname === '/seed-vector') {
  // «Волна по треку» для любого трека: каталог -> превью iTunes/Deezer -> эмбеддер.
  const artist = (url.searchParams.get('artist') || '').trim()
  const title = (url.searchParams.get('title') || '').trim()
  if (!title) return json(res, 400, { error: 'no title' })
  try {
    const hit = await resolveSeedVector(artist, title, { scUrl: url.searchParams.get('u') || '', duration: Number(url.searchParams.get('d')) || 0 })
    if (!hit) return json(res, 404, { error: 'нет превью — нечего эмбеддить' })
    return json(res, 200, hit)
  } catch (e) {
    return json(res, 502, { error: String((e && e.message) || e).slice(0, 160) })
  }
}

// Волна по плейлисту: средний вектор нескольких треков — «похоже на весь
// плейлист», а не «похоже на первый трек». Движок тот же, что у волны по треку.
if (url.pathname === '/wave-playlist') {
  const limit = Math.max(1, Math.min(50, Number(url.searchParams.get('limit') || 24) || 24))
  const plId = String(url.searchParams.get('playlistId') || '').trim()
  if (!plId) return json(res, 400, { error: 'нужен playlistId' })
  // Догрузка: фронт присылает треки, которые уже в очереди, и просим с запасом.
  const excluded = excludeSetOfParams(url.searchParams)
  const want = waveWant(limit, excluded)
  markPlayback()
  // Если у плейлиста ещё мало векторов, добираем их фоном после ответа:
  // откладываем старт, чтобы фоновый прогрев не отбирал эмбеддер у самого
  // запроса волны (он резолвит затравки через тот же эмбеддер).
  setTimeout(() => { try { kickPlaylistWarm(plId) } catch { /* не критично */ } }, testListen ? 200 : 6000).unref()
  try {
    const ndBase = process.env.NAVI_BASE || 'http://127.0.0.1:4533/rest'
    const ndAuth = C.navidrome.query
    const ndTracks = []
    try {
      const j = await ndRestJson(ndBase, ndAuth, '/getPlaylist?id=' + encodeURIComponent(plId))
      const pl = (j['subsonic-response'] || {}).playlist || {}
      for (const e of (pl.entry || [])) ndTracks.push({ artist: e.artist || '', title: e.title || '' })
    } catch { /* чисто каталожный плейлист — ниже добавим его треки */ }
    const cat = getCatalogPlaylist(plId)
    const catTracks = (cat && Array.isArray(cat.tracks)) ? cat.tracks : []
    // Полный список плейлиста (без обрыва на первых 8): нужен для языка,
    // выбора представительных затравок и артистов онлайн-добора.
    const primary = []
    const seenTracks = new Set()
    for (const t of [...ndTracks, ...catTracks]) {
      if (!t || !t.artist || !t.title) continue
      const key = normalizeKey(t.artist, t.title)
      if (seenTracks.has(key)) continue
      seenTracks.add(key)
      primary.push({ artist: t.artist, title: t.title, catId: t.id || t.catId || '' })
    }
    const db = getCatalog()
    // Затравки: первые 8 как раньше + равномерная выборка уже знакомых
    // каталогу/кэшу треков из остатка. Для большого плейлиста это даёт
    // покрытие разных его частей без холодного резолва сотен треков.
    const seeds = primary.slice(0, 8)
    if (primary.length > 8) {
      const seenSeeds = new Set(seeds.map((t) => normalizeKey(t.artist, t.title)))
      const reachable = primary.slice(8).filter((t) => {
        const key = normalizeKey(t.artist, t.title)
        if (seenSeeds.has(key)) return false
        if (seedVecs[key]) return true
        if (!db) return false
        try {
          const row = findByKey(db, t.artist, t.title)
          return Boolean(row && getVector(db, row.id))
        } catch { return false }
      })
      const take = Math.min(8, reachable.length)
      for (let i = 0; i < take; i++) {
        const idx = take <= 1 ? 0 : Math.round(i * (reachable.length - 1) / (take - 1))
        seeds.push(reachable[idx])
      }
    }
    const { events } = readListen()
    const cleanList = (list) => unplayableWave.filter(dropExcluded(filterAiMarked(filterDisliked(list), wantsNoAi(url)), excluded))
    // Вкус плейлиста — тоже вкус: его жанры/артисты/треки разрешают свой регион,
    // а уставший артист не рекомендуется, хотя сами треки плейлиста играют как раньше.
    const waveFilter = db ? waveTasteFilter({ db, events, extraTracks: primary.slice(0, 40) }) : null
    const cooldown = waveArtistCooldowns(events)
    const skipGuard = recentlySkippedKeys(events)
    const isRecentSkip = (item) => skipGuard.has(waveKeyOf(item && item.artist, item && item.title))
    const cleanOnline = (list) => cleanList(list).filter((item) => !isRecentSkip(item) && !(waveFilter && tasteFilterBlocks(waveFilter, item)) && !isCooledArtist(cooldown, item))
    // Онлайн-добор не зависит от векторов-затравок (он идёт по артистам
    // плейлиста), поэтому запускаем его параллельно с холодным резолвом
    // затравок — иначе задержки складываются.
    const onlineWanted = url.searchParams.get('online') !== '0' && primary.length > 0
    const onlineSeeds = []
    if (onlineWanted) {
      const seenArtists = new Set()
      const addArtistSeed = (name) => {
        for (const part of splitArtistName(canonicalArtist(name || ''))) {
          const value = String(part || '').trim()
          const key = value.toLowerCase()
          if (!key || key.length < 2 || seenArtists.has(key)) continue
          seenArtists.add(key)
          onlineSeeds.push({ kind: 'artist', value, weight: 2, source: 'playlist', style: null })
          if (onlineSeeds.length >= 8) break
        }
      }
      for (const t of seeds) addArtistSeed(t.artist)
      if (onlineSeeds.length < 8) for (const t of primary.slice(0, 32)) addArtistSeed(t.artist)
    }
    const onlineShareVal = 0.3
    let onlinePromise = null
    if (onlineWanted && onlineSeeds.length) {
      const catDbOnline = getCatalog()
      if (catDbOnline) {
        onlinePromise = onlineWaveCandidates(catDbOnline, {
          events, choice: null, onboarding: false, limit, share: onlineShareVal,
          waitMs: 2200, clean: cleanOnline, skipKeys: new Set(), seeds: onlineSeeds,
          poolTarget: Math.max(6, Math.ceil(limit * onlineShareVal) + 2),
        }).catch(() => [])
      }
    }
    const externalPromise = onlineWanted
      ? externalWaveItems(events, { seedArtist: seeds[0]?.artist || '', seedTitle: seeds[0]?.title || '', limit: 8 })
        .then((items) => items.filter((item) => !isRecentSkip(item) && !(waveFilter && tasteFilterBlocks(waveFilter, item)) && !isCooledArtist(cooldown, item)))
        .catch(() => [])
      : Promise.resolve([])
    // Знакомые каталогу/кэшу затравки резолвим первыми: они мгновенны и
    // гарантированно попадают в средний вектор даже при жёстком бюджете.
    const seedKnown = (t) => {
      const key = normalizeKey(t.artist, t.title)
      if (seedVecs[key] && seedVecs[key].vec) return true
      if (!db) return false
      try {
        const row = findByKey(db, t.artist, t.title)
        return Boolean(row && getVector(db, row.id))
      } catch { return false }
    }
    seeds.sort((a, b) => Number(seedKnown(b)) - Number(seedKnown(a)))
    let sum = null
    let used = 0
    const addVec = (vec) => {
      if (!vec || !vec.length) return false
      const v = Float64Array.from(vec)
      if (!sum) sum = new Float64Array(v.length)
      if (v.length !== sum.length) return false
      for (let i = 0; i < v.length; i++) sum[i] += v[i]
      used++
      return true
    }
    // Резолв затравок с ограниченной параллельностью: сеть (превью Deezer/iTunes)
    // идёт параллельно, эмбеддер сериализует withEmbedderLock. Раньше 8 холодных
    // сидов шли строго по очереди и волна по плейлисту собиралась до 90+ секунд.
    const pending = seeds.filter((s) => s.title && s.artist)
    const hits = new Array(pending.length).fill(null)
    let cursor = 0
    let settled = 0
    const worker = async () => {
      while (cursor < pending.length) {
        const i = cursor++
        try { hits[i] = await resolveSeedVector(pending[i].artist, pending[i].title) } catch { hits[i] = null }
        settled++
      }
    }
    const allDone = Promise.all(Array.from({ length: Math.min(6, pending.length) }, worker))
    // Холодный плейлист не должен держать пользователя минуту: ждём не больше
    // ~2.6 с (плюс до 6 с, если совсем ни одной затравки не успело ответить).
    // Недождавшиеся воркеры дозавершатся фоном и запишут векторы в кэш —
    // следующий запрос волны получит их уже мгновенно.
    await Promise.race([allDone, new Promise((r) => setTimeout(r, 2300))])
    if (!hits.some((h) => h && h.vec)) {
      const hard = Date.now() + 6000
      while (Date.now() < hard && !hits.some((h) => h && h.vec) && settled < pending.length) {
        await new Promise((r) => setTimeout(r, 50))
      }
    }
    for (const hit of hits) if (hit && hit.vec) addVec(hit.vec)
    // Запасной путь: у локальных треков каталожного вектора нет, зато у их
    // артистов он есть почти всегда — усредняем векторы знакомых артистов.
    if (!sum && db) {
      const artists = [...new Set(seeds.map((s) => String(s.artist || '').trim()).filter((a) => a.length > 1))]
      for (const a of artists.slice(0, 6)) {
        try {
          const rows = db.prepare('SELECT id FROM tracks WHERE lower(artist) = ? LIMIT 3').all(a.toLowerCase())
          for (const row of rows) { const v = getVector(db, row.id); if (v) addVec(v) }
        } catch { /* артиста нет в каталоге */ }
        if (used >= 6) break
      }
    }
    if (!sum || !used) return json(res, 200, { results: [], error: 'нет векторов у треков плейлиста' })
    let norm = 0
    for (let i = 0; i < sum.length; i++) norm += sum[i] * sum[i]
    norm = Math.sqrt(norm) || 1
    const seedVec = new Float32Array(sum.length)
    for (let i = 0; i < sum.length; i++) seedVec[i] = sum[i] / norm
    const noveltyRaw = Number(url.searchParams.get('novelty'))
    const novelty = Number.isFinite(noveltyRaw) ? Math.min(1, Math.max(0, noveltyRaw)) : 0.3
    // Язык плейлиста задаёт язык волны, если он доминирует (≥60% треков).
    const langTop = topLangs(langProfile(primary), 1)[0]
    const seedLang = langTop && (langTop.share ?? 0) >= 0.6 ? langTop.lang : null
    const wave = catalogWave(events, want, null, { seedVec, novelty, seedLang, visible: limit, tasteFilter: waveFilter, artistCooldown: cooldown })
    if (!wave) return json(res, 200, { results: [], error: 'каталог без векторов' })
    const clean = capArtists(cleanList(wave.results), MAX_PER_ARTIST)
    let waveList = clean.slice(0, limit)
    let onlineAdded = 0
    if (onlinePromise) {
      try {
        const picked = await onlinePromise
        const externalPicked = await externalPromise
        const allPicked = externalPicked.length ? [...externalPicked, ...picked] : picked
        if (allPicked.length) {
          const uncovered = primary.length > used * 2
          const merged = blendOnlineIntoWave(waveList, allPicked, { limit, share: onlineShareVal, from: uncovered ? 0 : 3 })
          waveList = merged.results
          onlineAdded = merged.added
        }
      } catch (e) {
        // Онлайн необязателен: волна остаётся каталожной, но причину видно в логе.
        console.error('[wave-online]', String((e && e.stack) || e).slice(0, 400))
      }
    }
    let finalList = capArtists(unplayableWave.filter(dropExcluded(filterAiMarked(filterDisliked(waveList), wantsNoAi(url)), excluded)), MAX_PER_ARTIST)
    if (waveFilter) {
      const ok = finalList.filter((it) => !tasteFilterBlocks(waveFilter, it))
      if (ok.length >= Math.min(limit, 6)) finalList = ok
    }
    if (cooldown.size) {
      const cooled = finalList.filter((it) => !isCooledArtist(cooldown, it))
      if (cooled.length >= Math.min(limit, 6)) finalList = cooled
    }
    if (skipGuard.size) {
      const skipped = finalList.filter((it) => !isRecentSkip(it))
      if (skipped.length >= Math.min(limit, 6)) finalList = skipped
    }
    return json(res, 200, { results: applyTrackCovers(finalList.slice(0, limit)), seeds: used, onlineCount: onlineAdded })
  } catch (e) {
    return json(res, 500, { error: String((e && e.message) || e).slice(0, 120) })
  }
}

// ── Лаборатория волны 2.3.0: алхимия, путь, полки ───────────────────────────
function parseLabTrack(raw) {
  const s = String(raw || '').trim()
  const cut = s.indexOf('|')
  if (cut <= 0) return null
  const artist = s.slice(0, cut).trim()
  const title = s.slice(cut + 1).trim()
  return artist && title ? { artist, title } : null
}

async function mapLimit(items, limit, fn) {
  const out = new Array(items.length).fill(null)
  let cursor = 0
  const worker = async () => {
    for (;;) {
      const i = cursor++
      if (i >= items.length) return
      try { out[i] = await fn(items[i], i) } catch { out[i] = null }
    }
  }
  await Promise.all(Array.from({ length: Math.min(Math.max(1, limit), items.length) }, worker))
  return out
}

// Алхимия: «хочу как эти треки, но без этого». Плюсы складываются, минусы
// вычитаются в пространстве эмбеддера; ранжирование — тот же каталог, что у волны.
if (url.pathname === '/wave/alchemy') {
  const limit = Math.max(1, Math.min(50, Number(url.searchParams.get('limit') || 20) || 20))
  const noveltyRaw = Number(url.searchParams.get('novelty') ?? 0.3)
  const novelty = Number.isFinite(noveltyRaw) ? Math.min(1, Math.max(0, noveltyRaw)) : 0.3
  const plusSpecs = url.searchParams.getAll('plus').map(parseLabTrack).filter(Boolean).slice(0, 8)
  const minusSpecs = url.searchParams.getAll('minus').map(parseLabTrack).filter(Boolean).slice(0, 8)
  if (!plusSpecs.length) return json(res, 400, { error: 'нужен хотя бы один плюс-трек (plus=артист|название)' })
  markPlayback()
  try {
    const { events } = readListen()
    const rankingEvents = rankingEventsFor(events)
    const specs = [...plusSpecs, ...minusSpecs]
    const resolved = await mapLimit(specs, 4, async (s) => {
      const hit = await resolveSeedVector(s.artist, s.title)
      return hit && Array.isArray(hit.vec) && hit.vec.length ? hit.vec : null
    })
    const plusVecs = resolved.slice(0, plusSpecs.length).filter(Boolean)
    const minusVecs = resolved.slice(plusSpecs.length).filter(Boolean)
    const used = {
      plus: plusSpecs.filter((_, i) => resolved[i]),
      minus: minusSpecs.filter((_, i) => resolved[plusSpecs.length + i]),
      unresolved: specs.filter((_, i) => !resolved[i]),
    }
    if (!plusVecs.length) {
      return json(res, 200, { results: [], error: 'не удалось определить вектор плюс-треков', used, source: 'alchemy' })
    }
    const vec = alchemyVector(plusVecs, minusVecs, { negativeWeight: 0.6 })
    if (!vec) return json(res, 200, { results: [], error: 'не удалось собрать вектор алхимии', used, source: 'alchemy' })
    // Сами размеченные треки в выдаче не нужны: это рецепт, а не ответ.
    const userExcluded = excludeSetOfParams(url.searchParams) || new Set()
    const excluded = new Set(userExcluded)
    for (const s of specs) excluded.add(waveKeyOf(s.artist, s.title))
    const want = waveWant(limit, excluded)
    const db = getCatalog()
    const wave = db ? await catalogWave(rankingEvents, want, null, {
      backgroundRank: true, seedVec: Float32Array.from(vec), seedLang: null,
      novelty, visible: limit, excluded,
    }) : null
    if (!wave || !Array.isArray(wave.results)) {
      return json(res, 200, { results: [], error: 'каталог без векторов', used, source: 'alchemy' })
    }
    const clean = capArtists(unplayableWave.filter(dropExcluded(filterAiMarked(filterDisliked(wave.results), wantsNoAi(url)), excluded)), MAX_PER_ARTIST)
    return json(res, 200, {
      results: applyTrackCovers(clean.slice(0, limit)),
      used, source: 'alchemy', degraded: null,
    })
  } catch (e) {
    return json(res, 500, { error: String((e && e.message) || e).slice(0, 140) })
  }
}

// Путь между двумя треками: точки на сфере между их векторами, по треку на шаг.
if (url.pathname === '/wave/path') {
  const from = { artist: (url.searchParams.get('fromArtist') || '').trim(), title: (url.searchParams.get('fromTitle') || '').trim() }
  const to = { artist: (url.searchParams.get('toArtist') || '').trim(), title: (url.searchParams.get('toTitle') || '').trim() }
  if (!from.artist || !from.title || !to.artist || !to.title) {
    return json(res, 400, { error: 'нужны fromArtist/fromTitle и toArtist/toTitle' })
  }
  const steps = Math.max(2, Math.min(10, Math.floor(Number(url.searchParams.get('steps') || 6) || 6)))
  const limit = Math.max(steps, Math.min(30, Number(url.searchParams.get('limit') || Math.min(30, steps * 2)) || steps * 2))
  markPlayback()
  try {
    const db = getCatalog()
    if (!db) return json(res, 200, { results: [], error: 'каталог недоступен', waypoints: steps, source: 'path' })
    const [hitFrom, hitTo] = await Promise.all([
      resolveSeedVector(from.artist, from.title).catch(() => null),
      resolveSeedVector(to.artist, to.title).catch(() => null),
    ])
    if (!hitFrom || !hitFrom.vec || !hitTo || !hitTo.vec) {
      return json(res, 200, { results: [], error: 'не удалось определить вектор начала или конца пути', waypoints: steps, source: 'path' })
    }
    const waypoints = pathWaypoints(Array.from(hitFrom.vec), Array.from(hitTo.vec), steps)
    const userExcluded = excludeSetOfParams(url.searchParams) || new Set()
    const excluded = new Set(userExcluded)
    excluded.add(waveKeyOf(from.artist, from.title))
    excluded.add(waveKeyOf(to.artist, to.title))
    const excludeIds = new Set()
    // id строк каталога для концов пути тоже исключаем.
    for (const s of [from, to]) {
      try { const row = findByKey(db, s.artist, s.title); if (row) excludeIds.add(row.id) } catch { /* нет в каталоге */ }
    }
    const perStep = Math.max(1, Math.floor(limit / Math.max(1, waypoints.length)))
    const results = []
    for (let w = 0; w < waypoints.length; w++) {
      let picked = 0
      try {
        const rows = rankCatalog(db, {
          profile: { vec: waypoints[w], evidence: 1 },
          limit: Math.max(perStep + 2, 4), perArtist: 1, novelty: 0,
          excluded, excludeIds,
        }) || []
        for (const row of rows) {
          if (picked >= perStep) break
          const key = waveKeyOf(row.artist, row.title)
          if (excluded.has(key) || (row.id && excludeIds.has(row.id))) continue
          const item = catalogItem(row)
          item.pathStep = w + 1
          item.pathOf = waypoints.length
          item.pathProgress = Math.round(((w + 1) / (waypoints.length + 1)) * 1000) / 1000
          item.reason = 'шаг ' + (w + 1) + ' из ' + waypoints.length + ' на пути'
          results.push(item)
          excluded.add(key)
          if (row.id) excludeIds.add(row.id)
          picked += 1
        }
      } catch { /* шаг без трека пропускаем, порядок сохраняется */ }
    }
    const clean = capArtists(unplayableWave.filter(dropExcluded(filterAiMarked(filterDisliked(results), wantsNoAi(url)), userExcluded)), MAX_PER_ARTIST)
    return json(res, 200, {
      results: applyTrackCovers(clean.slice(0, limit)),
      waypoints: waypoints.length,
      used: { from, to },
      source: 'path',
    })
  } catch (e) {
    return json(res, 500, { error: String((e && e.message) || e).slice(0, 140) })
  }
}

// Полки: «Новинки твоих артистов» (Release Radar) и «Забытое».
if (url.pathname === '/shelves' && req.method === 'GET') {
  const limit = Math.max(1, Math.min(24, Number(url.searchParams.get('limit') || 12) || 12))
  const now = Date.now()
  const cache = (globalThis.__shelvesCache ||= new Map())
  const userExcluded = excludeSetOfParams(url.searchParams)
  const cacheKey = DATA_DIR + '|' + (userExcluded ? [...userExcluded].sort().join(',') : '') + '|' + limit
  const cached = cache.get(cacheKey)
  if (cached && now - cached.at < 6 * 60 * 60 * 1000 && url.searchParams.get('refresh') !== '1') {
    // Дизлайки/snooze меняются чаще, чем живёт кэш: фильтруем и закэшированные
    // полки, иначе скрытый трек вернулся бы на полку вместе со старым ответом.
    return json(res, 200, {
      ...cached.value,
      releaseRadar: filterDisliked(cached.value.releaseRadar || []),
      forgotten: filterDisliked(cached.value.forgotten || []),
      cached: true,
    })
  }
  try {
    const { events } = readListen()
    const db = getCatalog()
    const forgotten = []
    if (db) {
      const rows = forgottenFromEvents(events, { now, limit: limit * 3 })
      for (const f of rows) {
        let row = null
        try { row = findByKey(db, f.artist, f.title) } catch { row = null }
        if (!row) continue
        const item = catalogItem(row)
        item.reason = 'давно не слушал' + (f.daysAgo ? ' · ' + f.daysAgo + ' дн.' : '')
        item.daysAgo = f.daysAgo
        forgotten.push(item)
      }
    }
    const cleanForgotten = capArtists(unplayableWave.filter(dropExcluded(filterAiMarked(filterDisliked(forgotten), wantsNoAi(url)), userExcluded)), MAX_PER_ARTIST).slice(0, limit)
    let releaseRadar = []
    try {
      const topArtists = []
      let profileVec = null
      if (db && events.length) {
        const profile = buildProfile(db, eventsWithDislikes(events), { libVectors: loadLibVectors(), seedVectors: seedVecs })
        profileVec = profile && profile.vec ? profile.vec : null
        // Только устойчивый положительный интерес: один старт/скип или
        // случайный фит не должен приносить на полку весь диск артиста.
        for (const stat of tasteProfile(events).topArtists) {
          if (Number(stat.weight) < RELEASE_MIN_ARTIST_WEIGHT) continue
          const a = String(stat.name || '').trim()
          if (a.length >= 2 && !topArtists.some((x) => x.toLowerCase() === a.toLowerCase())) topArtists.push(a)
          if (topArtists.length >= 6) break
        }
      }
      if (topArtists.length && profileVec) {
        const lists = await Promise.allSettled(topArtists.map((artist) => itunesSearch(artist, 25)))
        const all = []
        for (const res of lists) if (res.status === 'fulfilled' && Array.isArray(res.value)) all.push(...res.value)
        const heard = new Set()
        for (const ev of events) {
          if (ev && ev.artist && ev.title && !ev.preview && !ev.technical) heard.add(trackKey(ev.artist, ev.title))
        }
        const picked = releaseRadarFilter(all, topArtists, { now, maxAgeDays: 45, limit: limit * 3 })
        // Имя артиста — только повод проверить релиз. На полку он попадает,
        // если звук подтверждён вектором (каталог или seed-векторы) и близок
        // к текущему вкусу, а slowed/sped-up дубли схлопываются в один трек.
        const verified = verifiedReleaseRadar(picked, {
          vectorFor: (t, title) => {
            try {
              const row = findByKey(db, t.artist, title)
              const vec = row ? getVector(db, row.id) : null
              if (vec) return vec
            } catch { /* нет каталога — пробуем seed-вектор */ }
            const key = normalizeKey(t.artist, title)
            const seed = seedVecs[key] || seedVecs[normalizeKey(t.artist, t.title)]
            return seed && seed.vec ? seed.vec : null
          },
          profileVec,
          minSimilarity: RELEASE_MIN_SIMILARITY,
          limit: limit * 2,
        })
        const allowedIds = new Set(picked.filter((t) => {
          if (heard.has(trackKey(t.artist, t.title))) return false
          if (userExcluded && userExcluded.has(waveKeyOf(t.artist, t.title))) return false
          return true
        }).map((t) => t.id))
        releaseRadar = verified.filter((t) => allowedIds.has(t.id)).slice(0, limit)
        // filterDisliked включает дизлайки и snooze.
        releaseRadar = filterDisliked(releaseRadar).slice(0, limit)
      }
    } catch { releaseRadar = [] }
    const value = { releaseRadar, forgotten: cleanForgotten, updatedAt: now }
    cache.set(cacheKey, { at: now, value })
    return json(res, 200, value)
  } catch (e) {
    return json(res, 200, { releaseRadar: [], forgotten: [], error: String((e && e.message) || e).slice(0, 140) })
  }
}

if (url.pathname === '/wave/skip-report') {
  const limit = Math.max(1, Math.min(50, Number(url.searchParams.get('limit') || 12) || 12))
  const minSkips = Math.max(1, Math.min(20, Number(url.searchParams.get('minSkips') || 2) || 2))
  return json(res, 200, { results: skipReport(readListen().events, { now: Date.now(), limit, minSkips }) })
}

// Оцениваем только явно помеченные старты персональной волны.
if (url.pathname === '/wave/quality' && req.method === 'GET') {
  let policy = null
  try { policy = waveStore.quality() } catch (e) { console.error('wave-policy:', String((e && e.message) || e)) }
  return json(res, 200, { ...waveQuality(readListen().events), byArm: (policy && policy.byArm) || {}, policy })
}

function waveQuality(events) {
  const stats = { starts: 0, finishes: 0, skips: 0, saves: 0, rapidSkips: 0 }
  let active = null
  for (const e of events) {
    const key = trackKey(e.artist, e.title)
    if (e.type === 'start') {
      active = e.personalWave && !e.station && !e.preview && !e.selected ? { key } : null
      if (active) stats.starts++
    } else if (active && !e.preview && active.key === key) {
      if (e.type === 'like' && !active.saved) { stats.saves++; active.saved = true }
      if (!active.ended && (e.type === 'finish' || e.type === 'skip')) {
        if (e.type === 'skip') {
          stats.skips++
          // Скип раньше 15% трека — скорее листание/проверка, чем оценка вкуса.
          const ratio = playedRatio(e)
          if (ratio != null && ratio < 0.15) stats.rapidSkips++
        }
        else if ((playedRatio(e) ?? 1) >= .8) stats.finishes++
        active.ended = true
      }
    }
  }
  const rate = n => stats.starts ? n / stats.starts : null
  return { ...stats, finishRate: rate(stats.finishes), skipRate: rate(stats.skips), saveRate: rate(stats.saves) }
}

// Только каталоговая часть обычной волны. Переставляем близких кандидатов,
// не меняя состав, первую позицию и места локальных треков и свежих релизов.
function sequencePersonal(list, events, novelty, matrix, tempos, calm, heavy, now = Date.now()) {
  const known = new Set(), stable = new Map(), recent = new Map(), plays = new Map()
  let streak = 0
  for (const e of events) {
    if (!e.artist || e.preview) continue
    const artist = normStr(e.artist)
    known.add(artist)
    const age = now - Number(e.ts)
    if (!(age >= 0)) continue
    if (e.type === 'like' || e.type === 'finish') {
      const key = trackKey(e.artist, e.title)
      const count = plays.get(key) || 0
      if (e.type === 'finish') plays.set(key, count + 1)
      const weight = e.type === 'like' ? 3 : count ? 1.5 : 1
      const session = age < 30 * 60000
      const target = session ? recent : stable
      const decay = Math.exp(-age / (session ? 1800000 : 90 * 86400000))
      target.set(artist, Math.min(5, (target.get(artist) || 0) + weight * decay))
      if (session) streak = 0
    } else if (e.type === 'skip' && age < 30 * 60000) {
      streak = Number(e.pos) < 15 ? streak + 1 : 0
      recent.set(artist, Math.max(-5, (recent.get(artist) || 0) - (streak >= 2 ? 4 : 1)))
    }
  }
  const slots = [], pool = []
  const idOf = item => Number(item.catalogId || String(item.key || item.id || '').replace(/^cat:/, ''))
  const byId = new Set(list.filter(item => !item.songId).map(idOf).filter(Boolean))
  const indices = new Map()
  for (let i = 0; i < matrix.count && indices.size < byId.size; i++) {
    if (byId.has(matrix.ids[i])) indices.set(matrix.ids[i], i)
  }
  const energy = calm && profileCosine(matrix, calm)
  const mood = heavy && profileCosine(matrix, heavy)
  list.forEach((item, i) => {
    const row = indices.get(idOf(item))
    if (row == null || item.songId || !Number.isFinite(item.score)) return
    const meta = matrix.meta[row]
    const key = trackKey(item.artist, item.title)
    if (trackKey(meta.artist, meta.title) !== key) return
    const artist = normStr(item.artist)
    const taste = (stable.get(artist) || 0) * 0.012 + (recent.get(artist) || 0) * 0.024
    slots.push(i)
    pool.push({ item, i, row, artist, taste, bpm: tempos.get(key) || tempos.get(idOf(item)), energy: energy?.(row), mood: mood?.(row) })
  })
  const out = list.slice()
  let prev
  for (const slot of slots) {
    let best = 0, high = -Infinity
    if (prev && slot === prev.iOut + 1) {
      for (let j = 0; j < Math.min(5, pool.length); j++) {
        const c = pool[j]
        if (j && (c.i > slot + 4 || c.item.score < pool[0].item.score - 0.08)) continue
        const sim = cosinePair(matrix, prev.row, c.row)
        const discovery = !known.has(c.artist) && sim > 0.2 ? novelty * 0.12 : 0
        let score = c.taste + discovery + sim * 0.07 - j * 0.018
        if (prev.artist === c.artist) score -= 0.2
        if (c.bpm > 0 && prev.bpm > 0) score -= Math.min(1, Math.abs(c.bpm - prev.bpm) / 50) * 0.08
        if (energy) score -= Math.abs(c.energy - prev.energy) * 0.1
        if (mood) score -= Math.abs(c.mood - prev.mood) * 0.08
        if (score > high) { high = score; best = j }
      }
    }
    prev = pool.splice(best, 1)[0]
    prev.iOut = slot
    out[slot] = prev.item
  }
  return out
}

if (url.pathname === '/wave') {
  // Первый запрос приложения — волна. Поднимаем оба экстрактора здесь, пока
  // человек смотрит список: иначе первый клик платит ещё и за импорт yt_dlp
  // в новом python-процессе (~1-3 с). Флаг на globalThis, потому что тело
  // handle выполняется заново на каждый запрос.
  if (!globalThis.__ytBootWarm) {
    globalThis.__ytBootWarm = 1
    try {
      extractor(YT_PRIO_PLAY).warm().then((ok) => console.log('[yt] экстрактор воспроизведения: ' + (ok ? 'готов' : 'не поднялся')))
      extractor(YT_PRIO_WARM).warm().then((ok) => console.log('[yt] экстрактор прогрева: ' + (ok ? 'готов' : 'не поднялся')))
    } catch { /* прогрев не критичен */ }
  }
  const limit = Math.max(1, Math.min(50, Number(url.searchParams.get('limit') || 20) || 20))
  // Догрузка волны: фронт перечисляет треки, которые уже в очереди.
  let excluded = excludeSetOfParams(url.searchParams)
  let want = waveWant(limit, excluded)
  markPlayback() // пользователь активно листает: фон уступает дорогу
  kickPlaylistWarm()
  const tWave = Date.now()
  try {
    const { events } = readListen()
    // Одна шкала старой истории для всей волны, включая «Только новое» и догрузку.
    const rankingEvents = rankingEventsFor(events)
    // scope=own — «только моё»: фонд не участвует, волна целиком из библиотеки и истории.
    const scopeRaw = url.searchParams.get('scope')
    const scope = scopeRaw === 'own' ? 'own' : scopeRaw === 'new' ? 'new' : 'all'
    // Радио от любого трека: если пришёл artist+title, достаём вектор (каталог/превью/эмбеддер).
    const seedArtist = (url.searchParams.get('seedArtist') || '').trim()
    const seedTitle = (url.searchParams.get('seedTitle') || '').trim()
    const seedScUrl = (url.searchParams.get('scUrl') || '').trim()
    let seedVec = null
    const seedRequested = Boolean(!url.searchParams.get('seed') && seedArtist && seedTitle)
    const seedLang = seedRequested ? trackLang(seedArtist, seedTitle) : null
    const seedGenreParam = (url.searchParams.get('genre') || '').trim() || null
    const guardDb = getCatalog()
    // Радио по конкретному треку — явный выбор: его регион не режем профилем,
    // иначе сид из чужого региона давал бы волну «в никуда». Cooldown работает.
    const waveFilter = guardDb && !seedGenreParam && !seedRequested
      ? waveTasteFilter({ db: guardDb, events })
      : null
    const cooldown = waveArtistCooldowns(events)
    // Скипнутое не возвращается 5 часов — одинаково для каталога, онлайна и
    // внешних рекомендаций; сами плейлисты и библиотека не фильтруются.
    const skipGuard = recentlySkippedKeys(events)
    const isRecentSkip = (item) => skipGuard.has(waveKeyOf(item && item.artist, item && item.title))
    // Автоязык для онлайн-добора: тот же вывод из поведения, что и у каталога.
    // Заполняется ниже, когда известны personal/onboarding; до этого фильтр не активен.
    let autoLangPolicy = null
    const autoLangOk = (item) => {
      if (!autoLangPolicy) return true
      const l = trackLang(item && item.artist, item && item.title)
      if (l && l === autoLangPolicy.lang) return true
      if (item && item.artist && autoLangPolicy.artists.has(artistGroupKey(item.artist))) return true
      const tags = [item && item.tag, item && item.genre, styleTagForGenre(item && item.genre)]
        .filter(Boolean).map((x) => String(x).toLowerCase())
      return tags.some((t) => autoLangPolicy.tags.has(t))
    }
    const cleanOnlineBase = (list) => unplayableWave.filter(dropExcluded(filterAiMarked(filterDisliked(list), wantsNoAi(url)), excluded))
    const cleanOnline = (list) => {
      const base = cleanOnlineBase(list).filter((item) => autoLangOk(item) && !isRecentSkip(item) && !(waveFilter && tasteFilterBlocks(waveFilter, item)))
      // Cooldown смягчаем отдельно для знакомых и новых: иначе 70+ свежих
      // discovery-треков делали fresh >= 16 и relaxCooledOnline выбрасывал
      // все охлаждённые знакомые артисты, оставляя волну без основы.
      const isCooled = (item) => isCooledArtist(cooldown, item)
      const known = []
      const disc = []
      for (const item of base) ((item && item.discovery === true) ? disc : known).push(item)
      return relaxCooledOnline(known, isCooled).concat(relaxCooledOnline(disc, isCooled))
    }
    if (seedRequested) {
      // Радио по треку не должно начинать с того же трека: косинус 1.0
      // гарантирует ему первое место, и волна выглядит как «ничего не нашлось».
      const seedKey = waveKeyOf(seedArtist, seedTitle)
      if (!excluded || !excluded.has(seedKey)) {
        excluded = new Set(excluded || [])
        excluded.add(seedKey)
        want = waveWant(limit, excluded)
      }
    }
    // Онлайн-радио по артисту сида не зависит от вектора самого трека:
    // запускаем его параллельно с холодным резолвом вектора, чтобы задержки
    // не складывались (сид вне каталога: резолв + онлайн-добор).
    let seedOnlinePromise = null
    if (seedRequested && !seedGenreParam && url.searchParams.get('online') !== '0') {
      try {
        const catSeedOnline = getCatalog()
        if (catSeedOnline) {
          const seedShare = 0.3
          seedOnlinePromise = onlineWaveCandidates(catSeedOnline, {
            events, choice: null, onboarding: false, limit, share: seedShare, waitMs: 3200,
            clean: cleanOnline, skipKeys: new Set(), seeds: onlineSeedsForSeed(seedArtist),
            poolTarget: Math.max(6, Math.ceil(limit * seedShare) + 2),
          }).catch(() => [])
        }
      } catch { seedOnlinePromise = null }
    }
    if (seedRequested) {
      try {
        const hit = await resolveSeedVector(seedArtist, seedTitle, { scUrl: seedScUrl, duration: Number(url.searchParams.get('seedDuration')) || Number(url.searchParams.get('duration')) || 0 })
        if (hit && hit.vec) seedVec = Float32Array.from(hit.vec)
        else console.error('[wave] seed vector: нет превью для «' + seedArtist + ' — ' + seedTitle + '»')
      } catch (e) {
        seedVec = null
        console.error('[wave] seed vector: «' + seedArtist + ' — ' + seedTitle + '»: ' + String((e && e.message) || e))
      }
      // Не подменяем «волну по треку» личным профилем: иначе вместо русского
      // трека приходит сплошной фонк, и человек думает, что волна по треку врёт.
      if (!seedVec) return json(res, 200, { results: [], error: 'не удалось определить вектор трека', degraded: 'seed' })
    }
    const genres = (url.searchParams.get('genre') || '').trim() || null
    const salt = Number(url.searchParams.get('salt')) || 0
    // Ползунок новизны: 0 — строго по вкусу, 1 — исследовать. По умолчанию 0.3,
    // чтобы выдача не была зашорена, но и не превращалась в случайную.
    const noveltyRaw = Number(url.searchParams.get('novelty') ?? 0.3)
    const novelty = Number.isFinite(noveltyRaw) ? Math.min(1, Math.max(0, noveltyRaw)) : 0.3
    // Лестница деградации: пустой ответ — не повод показывать пустоту.
    // Сначала пробуем шире (7 дней → без фильтра → без профиля → библиотека),
    // и каждый шаг честно помечаем в ответе полем degraded.
    let navMap = null
    try { navMap = await navidromeSongMap(600) } catch { navMap = null }
    const personal = scope === 'all' && !genres && !seedArtist && !seedTitle && !url.searchParams.get('seed')
    const personalDb = personal && events.length && getCatalog()
    let versionTaste
    if (personalDb) {
      const matrix = matrixFor(personalDb)
      versionTaste = buildVersionTaste(rankingEvents,matrix.meta)
      if (versionTaste.size) addSpeedHints(versionTaste,matrix.meta,tempoMap(),(i,j)=>cosinePair(matrix,i,j))
    }
    const cleanWave = cleanOnlineBase
    const onboarding = url.searchParams.get('onboarding') === '1'
    const onboardingProfile = onboarding || personal ? readProfile(path.join(DATA_DIR, 'taste-onboarding.json')) : null
    if (personal && !onboarding) {
      try {
        const cat = getCatalog()
        if (cat) {
          const taste = eventsWithDislikes(events)
          const automatic = dominantLang(langProfile(taste, eventWeight))
          if (automatic) {
            const matrix = matrixFor(cat)
            const counts = statsFor(matrix).langCounts ??= (() => {
              const out = {}
              for (const row of matrix.meta) {
                const l = trackLang(row.artist, row.title)
                if (l) out[l] = (out[l] || 0) + 1
              }
              return out
            })()
            if ((counts[automatic] || 0) >= Math.max(3 * limit, 60)) {
              const allow = positiveOtherTaste(taste, matrix.meta, automatic)
              autoLangPolicy = { lang: automatic, tags: allow.tags, artists: allow.artists }
            }
          }
        }
      } catch { autoLangPolicy = null }
    }
    if (onboarding && (!personal || !onboardingProfile?.vec)) return json(res, 200, { results: [] })
    if (onboarding) {
      const db = getCatalog()
      const catalogReadyTracks = db ? countWithVectors(db) : 0
      if (catalogReadyTracks < CATALOG_MIN) {
        const seed = publicSeed()
        const catalogPreparing = Boolean(db && (seed.running || GROW.running || (autoSeedPending && !seed.done && needsSeed(countTracks(db)))))
        const catalogError = seed.error.startsWith('векторы:') ? 'Не удалось завершить анализ треков. Проверьте состояние каталога.'
          : seed.error ? 'Не удалось подготовить каталог. Проверьте состояние каталога.'
          : 'В каталоге пока недостаточно треков для подбора. Проверьте состояние каталога.'
        return json(res, 200, { results: [], catalogPreparing, catalogReadyTracks, catalogMinTracks: CATALOG_MIN,
          error: catalogPreparing ? undefined : catalogError })
      }
    }
    const localRecordings = waveRecordingBuckets(ndCache.songs)
    const waveLocalId = row => matchWaveRecording(row, localRecordings?.get(waveRecordingKey(row))).songId
    // Three catalog picks leave the existing discovery slots (first at index 3) alone.
    const closeStart = personal && !excluded && !url.searchParams.has('previous') ? 3 : 0
    const ladder = await buildWaveLadder({
      scope,
      onboarding,
      target: onboarding ? Math.min(limit, 20) : 1,
      playlists: listCatalogPlaylists,
      // Шаг каталога: свой фильтр услышанного, свой пул и свой профиль.
      catalog: (a) => catalogWave(rankingEvents, personal ? Math.max(want, limit + Math.ceil(limit / 2)) : want, url.searchParams.get('seed'), {
        backgroundRank: true, personal, closeStart, visible: limit,
        onlyNew: a.onlyNew, seedVec, seedLang, genres, novelty, salt, versionTaste,
        heardDays: a.heardDays, heardEvents: events, noProfile: a.noProfile, excluded, onboardingProfile: onboarding ? onboardingProfile : null,
        tasteFilter: waveFilter, artistCooldown: cooldown,
        personalPolicy: personal && !onboarding,
      }),
      // Для «Только моё» история влияет на подбор, но каталог не пополняет очередь.
      local: () => localMix(events, want, { allowCatalog: scope !== 'own' }),
      // Ручные дизлайки (data/dislikes.json) отсекаем здесь: rankCatalog про них
      // не знает, и раньше трек с кнопки «дизлайк» спокойно возвращался в волну.
      clean: cleanWave,
    })
    // Подмешиваем библиотеку только в общий поток: own уже локальный,
    // а для new локальный добор обошёл бы фильтр всей истории.
    let waveList = deferSkipped(ladder.results, events, Date.now(), personal && !onboarding)
    const policyArmByKey = new Map()
    for (const r of ladder.results || []) {
      if (r && r.arm) policyArmByKey.set(trackKey(r.artist, r.title), r.arm)
    }
    const openingSize = list => {
      const index = list.findIndex(row => !row.closeOpening)
      return index < 0 ? list.length : index
    }
    let localAdded = 0
    const isPolicyProtected = row => Boolean(row && row.arm &&
      (row.arm.bucket === 'explore' || row.arm.bucket === 'session'))
    // Онлайн — основной источник волны: защищаем только локальную библиотеку
    // (она точно играет). Слоты explore и session каталога тоже заменяются
    // онлайном, иначе они снова ставили в волну неиграющие каталожные треки,
    // а «текущий настрой» и так учтён в событиях вкуса для онлайн-затравок.
    const isNotOnlineReplaceable = row => Boolean(row && row.arm && row.arm.bucket === 'local')
    if (scope === 'all' && !onboarding) {
      try {
        // Доля считается от видимой части, а не от всей порции: при догрузке
        // ранжировщик отдаёт до limit*2 треков, и размазывать слоты по всем
        // значило бы не показать локальные в первых limit.
        const head = waveList.slice(0, limit)
        const tail = waveList.slice(limit)
        const merged = await mergeLocalIntoWave(head, { events, share: waveLocalShare(url), navMap, excluded,
          keep: Math.max(1, openingSize(head)), taste: ladder.meta.taste, protect: isPolicyProtected })
        waveList = merged.results.concat(tail)
        localAdded = merged.added
      } catch { /* локальный пул недоступен — волна остаётся каталоговой */ }
    }
    if (personal && !onboarding && !ladder.degraded && novelty > 0) waveList = blendNewReleases(waveList, events, limit, cleanWave, Date.now(), { rankedOnly: ladder.meta.tasteGuarded })
    // Онлайн-радио по вкусу: добирает то, чего нет в локальном каталоге, —
    // треки своих артистов, похожих на них и опор выбранных стилей. Живёт
    // отдельно от каталога (свой кэш в памяти), а фоновый /grow продолжает
    // закреплять найденное векторами. Отключается параметром ?online=0.
    let onlineAdded = 0
    const seedOnline = seedRequested && !genres && url.searchParams.get('online') !== '0'
    if ((personal || seedOnline) && url.searchParams.get('online') !== '0') {
      try {
        const cat = getCatalog()
        if (cat) {
          const rawChoice = readChoice(path.join(DATA_DIR, 'onboarding.json'))
          const choice = rawChoice
            ? { ...rawChoice, tags: resolveChoiceTags(cat, rawChoice), artists: rawChoice.artists || [] }
            : null
          // Слабый/холодный вкус (мало доказательств, онбординг) — онлайну
          // отдаём больше мест и ставим его с самого начала очереди, чтобы
          // первый трек не оказался случайным соседом из бедного жанра.
          // Для волны по треку онлайн добирает музыку артиста за пределами
          // каталога: без этого сид вне каталога получал только 5 тыс. чужих треков.
          const seedTaste = seedOnline ? onlineSeedsForSeed(seedArtist) : null
          const weakTaste = onboarding || !(ladder.meta && ladder.meta.ready)
          // У готовой персональной волны онлайн (Яндекс + SoundCloud) занимает
          // всю очередь, а каталог — только запас: добивает, если онлайна
          // не хватило на limit. 2.3.18–2.3.19 держали фиксированные 18/24
          // онлайна и 6/24 каталога — каталожные шли фоном даже когда пул
          // полон; теперь они подключаются лишь как страховка.
          const share = seedOnline ? 0.3
            : (weakTaste ? Math.max(0.6, onlineShare(onboarding))
              : (personal && !onboarding ? 1 : onlineShare(onboarding)))
          const skipKeys = new Set(waveList.map((r) => trackKey(r.artist, r.title)))
          if (excluded) {
            for (const k of excluded) {
              const cut = k.indexOf('|')
              skipKeys.add(cut < 0 ? trackKey(k, '') : trackKey(k.slice(0, cut), k.slice(cut + 1)))
            }
          }
          // Внешний коллаборативный сигнал (ListenBrainz CF / Last.fm) идёт
          // параллельно с iTunes-добором и не задерживает волну при сбое.
          const externalPromise = externalWaveItems(events, {
            seedArtist: seedOnline ? seedArtist : '',
            seedTitle: seedOnline ? seedTitle : '',
            limit: 10,
          }).catch(() => [])
          const picked = seedOnline && seedOnlinePromise
            ? await seedOnlinePromise
            : await onlineWaveCandidates(cat, {
              events,
              // Импортированный вкус из Яндекса ведёт затравки онлайн-радио (при
              // наличии токена и импорта), но не меняет «недавно слышанное» и профиль.
              seedEvents: personal && !seedOnline ? (() => {
                try { const imported = readYandexTasteEvents(); return imported.length ? [...(events || []), ...imported] : events } catch { return events }
              })() : null,
              choice: personal ? choice : null, onboarding, limit, share, salt,
              // Первый прогон после старта хаба набирает онлайн-пул с нуля:
              // при медленном iTunes/Яндексе 6.5 с не хватало (21–24 слота
              // получались только со второго запроса). 9 с — потолок первого
              // ожидания; на готовом пуле ответ идёт сразу (ожидание 150 мс).
              waitMs: seedOnline ? 3200 : (onboarding ? 7000 : 9000),
              clean: cleanOnline,
              skipKeys,
              seeds: seedOnline ? seedTaste : null,
              poolTarget: seedOnline ? Math.max(6, Math.ceil(limit * share) + 2) : null,
            })
          const externalPicked = (await externalPromise).filter((item) => autoLangOk(item) && !isRecentSkip(item) && !(waveFilter && tasteFilterBlocks(waveFilter, item)) && !isCooledArtist(cooldown, item))
          const allPicked = externalPicked.length ? [...externalPicked, ...picked] : picked
          if (allPicked.length) {
            const merged = blendOnlineIntoWave(waveList, allPicked, { limit, share, from: 0,
              protect: isNotOnlineReplaceable })
            waveList = merged.results
            onlineAdded = merged.added
          }
        }
      } catch (e) {
        // Онлайн необязателен: волна остаётся каталожной, но причину видно в логе.
        console.error('[wave-online]', String((e && e.stack) || e).slice(0, 400))
      }
    }
    // Локальная подмешка и свежие релизы добавляются ПОСЛЕ cleanWave лестницы —
    // прогоняем весь список через тот же фильтр ещё раз, иначе скрытый артист
    // (в т.ч. «A & B» при скрытом A), язык или ИИ-трек возвращались в очередь.
    waveList = cleanWave(waveList)
    if (personal && !onboarding) waveList = deferSkipped(waveList, events, Date.now(), true)
    if (personal && !onboarding && !ladder.degraded && waveList.length > 1) {
      const db = getCatalog()
      if (db) {
        const matrix = matrixFor(db)
        const keep = openingSize(waveList)
        const tail = sequencePersonal(waveList.slice(keep, limit), events, novelty, matrix, tempoMap(), calmAxis(matrix), heavyAxis(matrix))
        waveList = waveList.slice(0,keep).concat(tail,waveList.slice(limit))
      }
    }
    if (personal) {
      let previous
      try {
        const pair = JSON.parse(url.searchParams.get('previous'))
        if (Array.isArray(pair) && pair.length===2 && pair.every(x=>typeof x==='string')) previous={artist:pair[0],title:pair[1]}
      } catch { /* Older clients need no boundary hint. */ }
      waveList = arrangeVersions(waveList,{
        previous, unavailable:deadVideos, badLocal:ndCache.badLocal,
        localId:waveLocalId,
        cachedId:row=>{
          const hit = resolveCache[(row.artist+'|'+row.title).toLowerCase()]
          return hit?.artistCheck===1 && hit.versionCheck===2 && hit.v===RESOLVE_VERSION ? hit.id : null
        },
      })
      // Последний шаг — потолок скоростных версий уже после вставок библиотеки, свежих и sequencePersonal.
      waveList = capSpeedVersions(waveList, { head: 8, maxInHead: 1, maxShare: 0.15, versionTaste, previous })
    }
    // Автоматический фильтр вкуса и cooldown убирают чужие/уставшие треки
    // только когда после них остаётся нормальный выбор. Если пул маленький,
    // оставляем как есть: пустая волна хуже спорного соседа.
    const pruneGuarded = (list) => {
      let out = list
      if (skipGuard.size) {
        const ok = out.filter((it) => it.personal || !isRecentSkip(it))
        if (ok.length >= Math.min(limit, 6)) out = ok
      }
      if (waveFilter) {
        const ok = out.filter((it) => it.personal || !tasteFilterBlocks(waveFilter, it))
        if (ok.length >= Math.min(limit, 6)) out = ok
      }
      if (cooldown.size) {
        // Онлайн-пул уже прошёл cooldown в cleanOnline по мягкому правилу
        // relaxCooledOnline; повторно выкидывать его здесь нельзя — иначе
        // после бленда охлаждённые любимые артисты (весь Яндекс/SC) исчезали
        // из волны, а оставался один каталог.
        const ok = out.filter((it) => (it && (it.online === true || it.personal === true)) || !isCooledArtist(cooldown, it))
        if (ok.length >= Math.min(limit, 6)) out = ok
      }
      return out
    }
    waveList = pruneGuarded(waveList)
    // Личные треки в волне: скачанное, лайкнутое и из плейлистов. Вставляем
    // после онлайна, но с приоритетом над каталогом: каталог — только
    // последний запас, если личных и онлайн-треков не хватило на limit.
    let personalAdded = 0
    if (personal && !onboarding) {
      try {
        const personalShare = Number(process.env.WAVE_PERSONAL_SHARE) || PERSONAL_SHARE
        const pool = personalWaveCandidates({ navMap, catalog: getCatalog(), events, salt })
        const cleanPool = cleanOnlineBase(pool.downloads.concat(pool.likes, pool.playlists)).filter((it) => !isRecentSkip(it))
        const groups = { downloads: [], likes: [], playlists: [] }
        const groupOf = { download: 'downloads', like: 'likes', playlist: 'playlists' }
        for (const it of cleanPool) {
          const g = groupOf[it.personalKind]
          if (g) groups[g].push(it)
        }
        const taken = new Set(waveList.slice(0, limit).map((r) => trackKey(r.artist, r.title)))
        const perArtist = new Map()
        for (const r of waveList.slice(0, limit)) {
          const a = normStr(String(r.artist || '').split(',')[0] || '')
          if (a) perArtist.set(a, (perArtist.get(a) || 0) + 1)
        }
        const avoidArtists = new Set([...perArtist.entries()].filter(([, n]) => n >= MAX_PER_ARTIST).map(([a]) => a))
        const picked = pickPersonalTracks(groups, { limit, share: personalShare, taken, avoidArtists })
        const merged = mergePersonalIntoWave(waveList, picked, { limit, start: 3 })
        waveList = merged.results
        personalAdded = merged.added
      } catch (e) { console.error('[wave-personal]', String((e && e.stack) || e).slice(0, 300)) }
    }
    // Добор после всех фильтров: clean/cap/локальная подмешка могли урезать
    // очередь ниже limit. Просим ещё каталог с другой солью и доклеиваем
    // только то, что прошло те же фильтры и ещё не стоит в очереди.
    if (waveList.length < limit && scope !== 'own') {
      try {
        const have = new Set()
        for (const r of waveList) {
          if (r.id) have.add(r.id)
          have.add(trackKey(r.artist, r.title))
        }
        const need = limit - waveList.length
        // Догрузка обязана соблюдать выбранный режим: «Только новое» не имеет
        // права вернуть слышанное больше 14 дней назад (лестница для scope=new
        // держит onlyNew:true, heardDays:null на всех ступенях).
        const onlyNew = scope === 'new'
        const top = await catalogWave(rankingEvents, need + 12, null, {
          backgroundRank: true, personal, closeStart: 0, visible: limit, onlyNew,
          seedVec, seedLang, genres, novelty, salt: (Number(salt) || 0) + 7919, versionTaste,
          heardDays: onlyNew ? null : 14, heardEvents: events, excluded,
          onboardingProfile: onboarding ? onboardingProfile : null,
          tasteFilter: waveFilter, artistCooldown: cooldown,
          personalPolicy: personal && !onboarding,
        })
        if (top && Array.isArray(top.results)) {
          const extras = cleanWave(top.results).filter(r => {
            const k = trackKey(r.artist, r.title)
            if ((r.id && have.has(r.id)) || have.has(k)) return false
            if (r.id) have.add(r.id)
            have.add(k)
            return true
          })
          waveList = waveList.concat(extras).slice(0, limit)
        }
      } catch { /* добор не обязателен: отдаём что есть */ }
    }
    waveList = pruneGuarded(waveList)
    // Разрядка первичного артиста — самым последним шагом, после всех склеек и sequencePersonal.
    {
      waveList = capArtists(unplayableWave.filter(waveList), MAX_PER_ARTIST)
      let previous
      try {
        const pair = JSON.parse(url.searchParams.get('previous'))
        if (Array.isArray(pair) && pair.length === 2 && pair.every((x) => typeof x === 'string')) previous = { artist: pair[0], title: pair[1] }
      } catch { /* нет подсказки */ }
      waveList = spaceArtists(waveList, { previous, window: 4, head: 15 })
    }
    // Каталожные треки не должны идти сплошным блоком в хвосте: часть из них
    // не греется (YouTube то bot-check, то EXTRACT_FAILED) и стартует с
    // задержкой. Сначала уже закэшированные (0), затем непроверенные (1),
    // «тяжёлые» с двумя провалами прогрева (2) — в конец очереди; потом
    // разводим их равномерно между онлайн-слотами, не раньше третьего места.
    {
      try {
        const q = url.searchParams.get('quality') === 'eco' ? 'eco' : 'high'
        const adir = path.join(audioCacheDir(), 'yt')
        const fails = globalThis.__ytWarmFails
        waveList = orderCatalogByReadiness(waveList, (it) => {
          const artist = String(it.artist || ''), title = String(it.title || '')
          if (!artist || !title) return 1
          const key = ytFileKey(artist, title, q, null)
          const file = ytCachePath(adir, key, null, () => resolveCache[(artist + '|' + title).toLowerCase()]?.id)
          if (cacheFileOk(file)) return 0
          const n = fails ? (fails.get(trackKey(artist, title)) || 0) : 0
          return n >= 2 ? 2 : 1
        })
      } catch { /* порядок — не повод падать */ }
    }
    waveList = spreadCatalogInWave(waveList, { start: 2 })
    scheduleListenBrainzEnrich()
    perf.record('wave', Date.now() - tWave)
    perf.record('wave:' + scope, Date.now() - tWave)
    let results = applyTrackCovers(unplayableWave.filter(waveList).slice(0, limit).map(({closeOpening, ...row}) => row))
    // Локальный ID предпочтителен, если это та же запись, а не просто то же название.
    if (navMap && navMap.size) {
      results = results.map((it) => {
        const songId = it.songId || waveLocalId(it)
        if (!songId) return it
        const hit = navMap.get(trackKey(it.artist, it.title))
        const cover = !it.cover && hit?.songId === songId && hit.cover
        return { ...it, songId, ...(cover ? { cover } : {}) }
      })
    }
    // Wave 2.0: id запроса и рука каждого слота — для журнала показов и
    // атрибуции /listen (лайк/дослушивание/скип обновляют бандита).
    const waveId = crypto.randomUUID()
    results = results.map((it, slot) => {
      const key = trackKey(it.artist, it.title)
      const arm = it.arm || policyArmByKey.get(key) || (it.songId
        ? { clusterId: 'local', bucket: 'local', source: 'local', explore: true, armKey: 'local:local:local' }
        : (it.source && it.source !== 'catalog'
          ? { clusterId: 'online', bucket: 'online', source: String(it.source), explore: true, armKey: 'online:online:' + String(it.source) }
          : { clusterId: 'other', bucket: 'fallback', source: 'catalog', explore: true, armKey: 'catalog:fallback:other' }))
      return { ...it, waveId, slot, arm }
    })
    // Личные треки занимают свои слоты поверх онлайна, поэтому итоговый
    // счётчик онлайна считаем по фактическому составу очереди.
    const finalOnlineCount = results.filter((it) => !it.personal && it.source && it.source !== 'local' && it.source !== 'catalog').length
    try { waveStore.recordWave({ waveId, results, now: Date.now() }) } catch (e) { console.error('wave-policy:', String((e && e.message) || e)) }
    for (const t of results.slice(0, 8)) if (t.cover) warmImage(t.cover).catch(() => {})
    // Ссылки на первые треки резолвим заранее: иначе каждый новый трек —
    // 7 секунд yt-dlp, и всё это время играет превью.
    if (YT_WARM_MAX > 0) {
      const warmable = onboarding ? results.filter(t => t.ytId || /^yt:[A-Za-z0-9_-]{11}$/.test(t.id)) : results
      try { warmYtFiles(warmable.slice(0, YT_WARM_MAX), url.searchParams.get('quality') === 'eco' ? 'eco' : 'high') } catch { /* прогрев — не повод падать */ }
    }
    try { warmScWave(results) } catch { /* прогрев SoundCloud — не повод падать */ }
    return json(res, 200, {
      results,
      waveId,
      // Wave 2.0: состав плана (кластеры/сессия/исследование) для отладки и QA.
      policy: (ladder.meta && ladder.meta.policy) || null,
      // null — обычная волна; иначе { step, label } для честной пометки в UI.
      degraded: ladder.degraded,
      // На догрузке пустой пул позволяет клиенту вернуться только к своей очереди.
      error: ladder.error || (!results.length && ladder.meta.tasteGuarded && !excluded && !url.searchParams.has('previous')
        ? 'В каталоге пока нет подходящих треков для твоей волны.' : undefined),
      ready: Boolean(ladder.meta && ladder.meta.ready),
      evidence: (ladder.meta && ladder.meta.evidence) || 0,
      threshold: READY_EVIDENCE,
      source: (ladder.meta && ladder.meta.source) || 'local',
      // На каких языках слушает человек: [{lang, label, share}]. Пусто — сигнала нет.
      langs: (ladder.meta && ladder.meta.langs) || [],
      // Что система думает о «прямо сейчас»: вес сессии, её цельность, сколько
      // быстрых скипов и кого забанили до конца сессии. null — сессии нет.
      session: (ladder.meta && ladder.meta.session) || null,
      // Сколько треков в выдаче пришло из библиотеки, а не из каталога.
      localCount: localAdded,
      // Сколько — из онлайн-радио по вкусу (iTunes → полный звук через YouTube).
      onlineCount: finalOnlineCount,
      // Сколько — личных треков (скачанные, лайкнутые, из плейлистов).
      personalCount: personalAdded,
    })
  } catch (e) {
    return json(res, 500, { error: e.message })
  }
}

if (url.pathname === '/mix') {
  const limit = Math.max(1, Math.min(50, Number(url.searchParams.get('limit') || 20) || 20))
  const events = rankingEventsFor(readListen().events)
  // Пул — локальные файлы, профиль — из каталога (см. localMix). features.json больше не читаем:
  // он 28-мерный, это другая модель эмбеддингов, с каталогом (512) несравнимо.
  const mix = await localMix(events, limit)
  let results = mix.results
  try {
    const map = await navidromeSongMap(600)
    if (map && map.size) results = resolveSongIds(results, map)
  } catch { /* тихая деградация: отдаём без songId */ }
  // У трека без обложки в библиотеке спрашиваем каталог: у 1911 треков cover_url есть.
  const catDb = getCatalog()
  if (catDb) {
    results = results.map((it) => {
      if (it.cover) return it
      const cat = findByKey(catDb, it.artist, it.title)
      return cat && cat.cover_url ? { ...it, cover: cat.cover_url } : it
    })
  }
  // localPool — сколько треков с диска реально участвовало в выборе.
  // Без него не видно, работает ли добор каталога и не сузился ли пул.
  let cleanMix = capArtists(unplayableWave.filter(filterDisliked(filterAiMarked(results, wantsNoAi(url)))), MAX_PER_ARTIST).slice(0, limit)
  // Добор после финальных фильтров: дизлайк/ИИ/кап могли убрать часть
  // локальной выдачи, и микс не должен молча прийти короче запрошенного.
  if (cleanMix.length < limit) {
    try {
      const have = new Set()
      for (const r of cleanMix) { if (r.id) have.add(r.id); have.add(trackKey(r.artist, r.title)) }
      const w = catalogWave(events, limit - cleanMix.length + 10, null, {
        personal: true, closeStart: 0, visible: limit, novelty: 0.3, heardDays: 14, heardEvents: events,
      })
      if (w && Array.isArray(w.results)) {
        const extras = unplayableWave.filter(filterDisliked(filterAiMarked(w.results, wantsNoAi(url))))
        for (const r of capArtists(extras, MAX_PER_ARTIST)) {
          if (cleanMix.length >= limit) break
          const k = trackKey(r.artist, r.title)
          if ((r.id && have.has(r.id)) || have.has(k)) continue
          if (r.id) have.add(r.id)
          have.add(k)
          cleanMix.push(r)
        }
        cleanMix = capArtists(cleanMix, MAX_PER_ARTIST).slice(0, limit)
      }
    } catch { /* остаёмся с тем, что дал локальный микс */ }
  }
  return json(res, 200, { ready: mix.ready, evidence: mix.evidence, localPool: mix.localPool || 0, results: applyTrackCovers(cleanMix) })
}

if (url.pathname === '/weekly') {
  const limit = Math.max(1, Math.min(50, Number(url.searchParams.get('limit') || 18) || 18))
  // Основной путь — тот же каталожный скорер, что у /wave: профиль по
  // событиям, онбординг-приор, направления, skip/fatigue и cap артиста.
  try {
    const events = rankingEventsFor(readListen().events)
    const w = catalogWave(events, Math.max(limit * 2, 24), null, {
      personal: true, visible: limit, closeStart: 0, novelty: 0.35, heardDays: 14,
    })
    if (w && Array.isArray(w.results) && w.results.length) {
      const cleanWeekly = capArtists(unplayableWave.filter(filterDisliked(filterAiMarked(w.results, wantsNoAi(url)))), MAX_PER_ARTIST)
      return json(res, 200, {
        results: cleanWeekly.slice(0, limit).map((r) => ({ artist: r.artist, title: r.title, score: Math.round((Number(r.score) || 0) * 1000) / 1000 })),
        source: 'catalog',
      })
    }
  } catch { /* каталог ещё не готов — старый локальный путь ниже */ }
  // Резерв без каталога: 28-мерные features.json + история. Нужен только на
  // первом запуске, пока векторы каталога не построены.
  const hist = readHistory()
  const norm = (a, t) => (String(a || '') + '|' + String(t || '')).toLowerCase()
  const played = new Set(hist.map((h) => norm(h.artist, h.title)))
  const feats = readFeatures()
  const rows = Object.entries(feats).map(([, v]) => ({ artist: v.artist || '', title: v.title || '', v: v.v || [] }))
  const cos = (a, b) => {
    let d = 0, na = 0, nb = 0
    for (let i = 0; i < a.length; i++) { d += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i] }
    return d / Math.sqrt(na * nb || 1)
  }
  const liked = rows.filter((r) => played.has(norm(r.artist, r.title)) && r.v.length)
  const prof = liked.length ? liked[0].v.map((_, i) => liked.reduce((s2, r) => s2 + (r.v[i] || 0), 0) / liked.length) : null
  const fresh = rows.filter((r) => !played.has(norm(r.artist, r.title)))
  const scored = fresh.map((r) => ({ artist: r.artist, title: r.title, score: prof && r.v.length ? cos(prof, r.v) : 0.5 }))
  scored.sort((a, b) => b.score - a.score)
  const cleanWeekly = capArtists(unplayableWave.filter(filterDisliked(filterAiMarked(scored, wantsNoAi(url)))), MAX_PER_ARTIST)
  return json(res, 200, { results: cleanWeekly.slice(0, limit).map((r) => ({ ...r, score: Math.round(r.score * 1000) / 1000 })), source: prof ? 'vectors' : 'random' })
}

if (url.pathname === '/delete-file') {
  if (req.method !== 'POST') return json(res, 405, { error: 'только POST' })
  const p = url.searchParams.get('path') || ''
  // Navidrome getSong.path отдаёт относительный путь от корня библиотеки.
  // path.resolve(p) без базы искал бы его рядом с cwd хаба и отвергал «вне библиотеки».
  if (!p || !C.paths.library) return json(res, 400, { error: 'не указан путь' })
  const abs = path.isAbsolute(p) ? path.resolve(p) : path.resolve(C.paths.library, p)
  // Путь библиотеки у каждого свой: сравниваем с настройкой, а не с литералом.
  if (!insideLibrary(abs, C.paths.library) || abs === path.resolve(C.paths.library)) return json(res, 400, { error: 'вне библиотеки' })
  try {
    fs.rmSync(abs, { force: true })
    void scanLibrary().catch(() => {})
    return json(res, 200, { ok: true, path: abs })
  } catch (e) {
    return json(res, 500, { error: String(e.message || e).slice(0, 160) })
  }
}

if (url.pathname === '/yt-warm') {
  const artist = (url.searchParams.get('artist') || '').trim()
  const title = (url.searchParams.get('title') || '').trim()
  if (!title) return json(res, 200, { queued: false })
  const audioDir = path.join(audioCacheDir(), 'yt')
  fs.mkdirSync(audioDir, { recursive: true })
  const key = ytFileKey(artist, title, url.searchParams.get('q') === 'eco' ? 'eco' : 'high', ytId)
  const file = ytCachePath(audioDir, key, ytId, () => resolveCache[(artist + '|' + title).toLowerCase()]?.id)
  if (cacheFileOk(file)) return json(res, 200, { ready: true })
  // Качается прямо сейчас — не трогаем файл: он ещё меньше порога, но живой.
  if (ytWarming.has(key) || ytDownloading.has(key)) return json(res, 200, { queued: true })
  // Пустой файл от прошлого обрыва: убираем, иначе прогрев решит, что готово.
  dropBadCacheFile(file)
  // Прогрев — всегда фон, даже когда его просит фронт: иначе три прогрева
  // встают в пул воспроизведения и клик по треку ждёт их по очереди.
  const warm = warmFile(key, artist, title, file, url.searchParams.get('q') === 'eco' ? 'eco' : 'high', ytId)
  return json(res, 200, { queued: Boolean(warm) })
}

/**
 * Поправка громкости для трека: сколько дБ добавить, чтобы он зазвучал на -14 LUFS.
 *
 * Отдаём множитель для GainNode. Данные берём из паспорта, который пишется при
 * скачивании. Если трека в кэше нет или паспорт старый (без lufs), отвечаем
 * factor 1 и меряем в фоне — плеер не должен ждать 0.76 с ради поправки.
 */
if (url.pathname === '/yt-gain') {
  const artist = (url.searchParams.get('artist') || '').trim()
  const title = (url.searchParams.get('title') || '').trim()
  if (!title) return json(res, 400, { error: 'no title' })
  // Ключ тот же, что у /yt-audio и /yt-warm, вместе с качеством: иначе для
  // эконома файл лежит как <key>.eco.m4a, а gain искал <key>.m4a, не находил
  // и молча отдавал factor 1 — нормализация громкости в экономе не работала.
  const key = ytFileKey(artist, title, url.searchParams.get('q') === 'eco' ? 'eco' : 'high', ytId)
  const file = ytCachePath(path.join(audioCacheDir(), 'yt'), key, ytId, () => resolveCache[(artist + '|' + title).toLowerCase()]?.id)
  const none = { lufs: null, tp: null, db: 0, factor: 1 }
  if (!cacheFileOk(file)) return json(res, 200, none)
  let stamp = null
  try { stamp = JSON.parse(fs.readFileSync(file + '.json', 'utf8')) } catch { stamp = null }
  if (stamp && Number.isFinite(stamp.lufs)) {
    const db = gainDbFor(stamp.lufs, Number.isFinite(stamp.tp) ? stamp.tp : null)
    return json(res, 200, { lufs: stamp.lufs, tp: stamp.tp ?? null, db, factor: gainFactorFor(stamp.lufs, Number.isFinite(stamp.tp) ? stamp.tp : null) })
  }
  // Паспорта с громкостью нет: меряем в фоне и дописываем, чтобы следующий
  // запрос (и следующее проигрывание) уже получили поправку.
  if (!testListen && !ytGainMeasuring.has(file)) {
    const p = measureLoudness(file, { ffmpeg: C.paths.ffmpeg })
      .then((loud) => {
        if (!loud) return
        try {
          const cur = JSON.parse(fs.readFileSync(file + '.json', 'utf8'))
          cur.lufs = loud.lufs
          cur.tp = loud.peakDbfs
          fs.writeFileSync(file + '.json', JSON.stringify(cur))
        } catch {
          // Паспорта нет — создаём минимальный, чтобы замер не потерялся.
          try { fs.writeFileSync(file + '.json', JSON.stringify({ lufs: loud.lufs, tp: loud.peakDbfs, at: Date.now() })) } catch { /* ignore */ }
        }
      })
      .catch(() => {})
      .finally(() => ytGainMeasuring.delete(file))
    ytGainMeasuring.set(file, p)
  }
  return json(res, 200, none)
}

if (url.pathname === '/yt-prepare') {
  // Предзагрузка «на будущее»: добываем прямой URL и открываем коннект к CDN, но файл не качаем.
  // Нужна потому, что холодный старт упирается в 2.5 с yt-dlp + 2.5 с рукопожатия с CDN.
  const artist = (url.searchParams.get('artist') || '').trim()
  const title = (url.searchParams.get('title') || '').trim()
  if (!title) return json(res, 400, { error: 'no title' })
  const ckey = ytDirectKey(artist, title, ytId)
  const cached = ytUrlCache.get(ckey)
  if (cached && Date.now() - cached.at < 3 * 3600 * 1000) return json(res, 200, { ready: true, cached: true })
  try {
    const t0 = Date.now()
    const direct = await ytDirect(artist, title, YT_PRIO_PLAY, ytId)
    if (ytUrlCache.size > 300) ytUrlCache.delete(ytUrlCache.keys().next().value)
    ytUrlCache.set(ckey, { ...ytUrlCache.get(ckey), url: direct, at: Date.now() })
    // Лёгкий Range-запрос: поднимаем TLS/TCP к CDN, чтобы play не ждал рукопожатие.
    const warmHeaders = ytUrlCache.get(ckey)?.headers
    try { const warm = await fetch(direct, { headers: { ...warmHeaders, Range: 'bytes=0-1' }, signal: AbortSignal.timeout(8000) }); await warm.arrayBuffer() } catch { /* коннект не критичен */ }
    return json(res, 200, { ready: true, ms: Date.now() - t0 })
  } catch (e) {
    return json(res, 502, { error: String((e && e.message) || e).slice(0, 140) })
  }
}

// SoundCloud как РАБОЧИЙ источник, а не только диагностика.
//
// Почему файл, а не стрим: SoundCloud отдаёт HLS (playlist.m3u8), а Chromium
// в <audio> его не играет — нужен hls.js, то есть новая зависимость ради
// одного источника. Поэтому качаем трек в кэш и отдаём файл: первый запуск
// ~3–8 с, второй — мгновенно, плюс появляется офлайн-копия. Потолок и
// вытеснение — тот же LRU, что у yt-кэша.
/**
 * Фолбэк «YouTube недоступен → SoundCloud».
 *
 * Зачем: без zapret/VPN YouTube может не отвечать вообще, и тогда каталожный
 * трек не играет ничем — хотя тот же трек часто лежит на SoundCloud. Пользователь
 * просил именно это: если основной источник недоступен, брать из доступных.
 *
 * Никаких советов и модалок: тихо берём другой источник. Если и он молчит —
 * отдаём ошибку, как раньше.
 */
const scPickCache = (globalThis.__scPickCache ||= new Map())
const scLookups = (globalThis.__scLookups ||= new Map())
const scHealth = (globalThis.__scHealth ||= reserveHealth())
const unavailableAudio = (globalThis.__unavailableAudio ||= unavailableTracks())
const ageRejectedPlayback = (globalThis.__ageRejectedPlayback ||= new Map())
function sharedScLookup(artist, title, quality, speculative = false, budgetMs = 0) {
  const key = scReleaseKey(artist, title, quality)
  const pending = scLookups.get(key)
  if (pending) return pending
  // Не создаём очередь фоновых процессов за медленным поиском.
  if (speculative && scLookups.size) return
  const lookup = scFindTrack(artist, title, quality, speculative, budgetMs).catch(() => null)
    .finally(() => scLookups.delete(key))
  scLookups.set(key, lookup)
  return lookup
}
function scReleaseKey(artist, title, quality) {
  const pair = artist.toLowerCase().replace(/^([^,&]+)(?:, | & )([^,&]+)$/, '$1 & $2')
  return JSON.stringify([pair, title.toLowerCase(), quality])
}
async function scFindTrack(artist, title, quality, speculative, budgetMs = 0) {
  const ckey = scReleaseKey(artist, title, quality)
  const hit = scPickCache.get(ckey)
  if (hit && Date.now() - hit.at < 6 * 3600 * 1000) return hit.url
  // Приостановка касается только автоматического поиска, не каталога или готового файла.
  if (scHealth.paused()) {
    console.log('[sc-search]', JSON.stringify({ status: 'paused' }))
    return null
  }
  // В запросе SoundCloud плохо работает «&» и жанровые скобки «(Mylancore/Hardstyle)»:
  // чистим их для запроса, но проверку версий в scMatchTrack делаем по полному title.
  const q = (artist + ' ' + title.replace(/[([{][^\])}]*[)\]}]/g, ' ')).replace(/\s*[&]\s*/g, ' ').replace(/\s+/g, ' ').trim()
  const started = Date.now()
  const reference = releaseRef(artist, title, true)
  // Ограничиваем сам дочерний процесс, а не только ожидание HTTP-ответа.
  // Живой ответ SoundCloud приходит за 4.5–5.0 с — при бюджете 4 с мы убивали его
  // ровно перед ответом, два таймаута подряд ставили scHealth на паузу 30 с.
  const timeout = budgetMs > 0 ? budgetMs : (speculative ? Math.max(SC_FALLBACK_BUDGET_MS, 8000) : SC_FALLBACK_BUDGET_MS)
  let status = 'ok'
  const items = await scSearch(q, 6, timeout).catch(error => {
    status = error.killed ? 'timeout' : 'failed'
    console.log('[sc-search] сбой: ' + status + ' ' + String(error?.stderr || error?.message || '').replace(/\s+/g, ' ').slice(0, 180))
    return []
  })
  scHealth.report(status)
  console.log('[sc-search]', JSON.stringify({ ms: Date.now() - started, count: items.length, status }))
  if (status !== 'ok') return null
  if (!items.length) return ''
  const release = await reference
  // Тот же принцип, что у ytPick: заголовок важнее канала, длительность — подсказка.
  const best = scMatchTrack(items, artist, title, { release, verifiedReserve })
  if (!best) return ''
  if (scPickCache.size > 300) scPickCache.delete(scPickCache.keys().next().value)
  scPickCache.set(ckey, { url: best.url, at: Date.now(), verified: verifiedReserve(best, release) })
  return best.url
}

function scCacheFile(trackUrl) {
  const dir = path.join(audioCacheDir(), 'sc')
  fs.mkdirSync(dir, { recursive: true })
  const key = crypto.createHash('sha1').update(String(trackUrl)).digest('hex').slice(0, 32)
  return path.join(dir, key + '.m4a')
}

function ensureScFile(trackUrl) {
  const file = scCacheFile(trackUrl)
  const active = scDownloading.get(file)
  if (active) return active
  if (cacheFileOk(file)) return Promise.resolve(file)
  const job = scDownload(trackUrl, file).finally(() => scDownloading.delete(file))
  scDownloading.set(file, job)
  return job
}

/**
 * Фоновый прогрев первых SoundCloud-треков волны: /sc-audio сначала качает
 * файл целиком (yt-dlp), поэтому к тому моменту, как до трека дойдёт очередь,
 * он уже лежит в кэше. Первые 3 слота — Яндекс, так что времени хватает;
 * ensureScFile сам дедуплицирует одновременные загрузки.
 */
function warmScWave(rows, max = 3) {
  const urls = []
  for (const r of Array.isArray(rows) ? rows : []) {
    if (!r || r.source !== 'soundcloud' || !/^https?:\/\//i.test(String(r.url || ''))) continue
    if (urls.includes(r.url)) continue
    urls.push(String(r.url))
    if (urls.length >= max) break
  }
  urls.forEach((u, i) => {
    setTimeout(() => { ensureScFile(u).catch(() => {}) }, 600 + i * 900)
  })
}

const scClipJobs = (globalThis.__scClipJobs ||= new Map())
function scClipFile(trackUrl, seconds) {
  return scCacheFile(trackUrl).replace(/\.m4a$/, '.clip' + seconds + '.m4a')
}

/**
 * Короткий отрывок SC-трека для вектора сида/прогрева. Полный трек на CPU
 * эмбеддится 20–40 с, 30-секундный отрывок — ~3 с; для жанра и тембра этого
 * достаточно, как и у 30-секундных превью Deezer/iTunes.
 */
async function ensureScClip(trackUrl, seconds) {
  const clip = scClipFile(trackUrl, seconds)
  const active = scClipJobs.get(clip)
  if (active) return active
  if (cacheFileOk(clip)) return Promise.resolve(clip)
  const job = (async () => {
    const full = await ensureScFile(trackUrl)
    const tmp = clip.replace(/\.m4a$/, '.part.m4a')
    try {
      await new Promise((resolve, reject) => {
        execFile(C.paths.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-t', String(seconds), '-i', full,
          '-vn', '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', tmp],
        { timeout: 30000, windowsHide: true }, (err) => (err ? reject(err) : resolve()))
      })
      fs.renameSync(tmp, clip)
      return clip
    } catch (e) {
      try { fs.rmSync(tmp, { force: true }) } catch { /* ignore */ }
      throw e
    }
  })().finally(() => scClipJobs.delete(clip))
  scClipJobs.set(clip, job)
  return job
}

function scDownloadOnce(trackUrl, file) {
  // Без client_id yt-dlp падает на SoundCloud с «Unable to extract client id».
  return getScClientId({ timeoutMs: 4000 }).catch(() => '').then((cid) => new Promise((resolve, reject) => {
    const tmp = file.replace(/\.m4a$/, '.part.m4a')
    execFile(pyBin(), ['-m', 'yt_dlp', '--no-warnings', '--no-playlist',
      ...nodeJsRuntimeArgs(), ...scYtDlpArgs(cid),
      '-f', 'bestaudio[abr<=160]/bestaudio', '--socket-timeout', '10', '-o', tmp, trackUrl],
      { timeout: 180000, windowsHide: true, env: { ...process.env, SSL_CERT_FILE: sslCertFile } },
      (err) => {
        if (err) { try { fs.rmSync(tmp, { force: true }) } catch { /* ignore */ } return reject(err) }
        try {
          if (!fs.existsSync(tmp)) return reject(new Error('soundcloud: файл не создан'))
          fs.renameSync(tmp, file)
          evictYtCache(path.dirname(file))
          resolve(file)
        } catch (e) { reject(e) }
      })
  }))
}

async function scDownload(trackUrl, file) {
  let lastError
  // SoundCloud/yt-dlp периодически обрывает соединение на первом запуске
  // (устаревший client_id, разовый 403/обрыв HLS). Три попытки с короткой
  // паузой и свежим client_id чаще спасают трек от 502.
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      return await scDownloadOnce(trackUrl, file)
    } catch (e) {
      lastError = e
      if (attempt < 2) {
        await new Promise((r) => setTimeout(r, 300 * (attempt + 1)))
        try { resetScClientCache({}) } catch { /* best effort */ }
      }
    }
  }
  throw lastError
}

/**
 * Отдача аудиофайла с поддержкой Range (перемотка и повторный старт).
 * Вынесено, потому что файлов теперь два типа: /sc-audio и SC-фолбэк в /yt-audio.
 */
function streamFile(res, req, file) {
  let stat
  try { stat = fs.statSync(file) } catch { return json(res, 404, { error: 'нет файла' }) }
  res.setHeader('Access-Control-Allow-Origin', '*')
  const size = stat.size
  const send = (from, to) => {
    const stream = fs.createReadStream(file, { start: from, end: to })
    stream.on('error', () => { try { res.destroy() } catch { /* ignore */ } })
    res.on('close', () => stream.destroy())
    stream.pipe(res)
  }
  const range = req.headers.range
  if (range) {
    const m = /bytes=(\d*)-(\d*)/.exec(range)
    let from = Number((m && m[1]) || 0)
    let to = m && m[2] ? Number(m[2]) : size - 1
    if (!Number.isFinite(from) || from < 0) from = 0
    if (!Number.isFinite(to) || to >= size) to = size - 1
    if (from >= size || to < from) {
      res.writeHead(416, { 'Content-Range': 'bytes */' + size })
      res.end()
      return
    }
    res.writeHead(206, {
      'Content-Type': 'audio/mp4',
      'Accept-Ranges': 'bytes',
      'Content-Range': 'bytes ' + from + '-' + to + '/' + size,
      'Content-Length': String(to - from + 1),
      'Cache-Control': 'no-store',
    })
    return send(from, to)
  }
  res.writeHead(200, { 'Content-Type': 'audio/mp4', 'Accept-Ranges': 'bytes', 'Content-Length': String(size), 'Cache-Control': 'no-store' })
  return send(0, size - 1)
}

if (url.pathname === '/sc-audio') {
  markPlayback()
  const trackUrl = url.searchParams.get('u') || ''
  if (!/^https?:\/\//i.test(trackUrl)) return json(res, 400, { error: 'нужен url трека' })
  const file = scCacheFile(trackUrl)
  if (!fs.existsSync(file)) {
    let pending = scDownloading.get(file)
    if (!pending) {
      pending = scDownload(trackUrl, file)
      scDownloading.set(file, pending)
      pending.catch(() => {}).finally(() => scDownloading.delete(file))
    }
    try { await pending } catch (e) {
      return json(res, 502, { error: String((e && e.message) || e).slice(0, 160) })
    }
  }
  return streamFile(res, req, file)
}

if (url.pathname === '/sc-clip') {
  // Отрывок для эмбеддера: markPlayback не зовём — может быть фоновый прогрев.
  const trackUrl = url.searchParams.get('u') || ''
  if (!/^https?:\/\//i.test(trackUrl)) return json(res, 400, { error: 'нужен url трека' })
  const seconds = Math.max(10, Math.min(45, Number(url.searchParams.get('d')) || 30))
  let clip = ''
  try {
    clip = await ensureScClip(trackUrl, seconds)
  } catch (e) {
    return json(res, 502, { error: 'не удалось подготовить отрывок: ' + String((e && e.message) || e).slice(0, 140) })
  }
  return streamFile(res, req, clip)
}

if (url.pathname === '/yt-stream') {
  markPlayback()
  // Быстрый старт: не качаем файл целиком, а отдаём редирект на прокси с прямым URL.
  // Файловый /yt-audio остаётся фолбэком (и источником офлайн-кэша).
  const artist = (url.searchParams.get('artist') || '').trim()
  const title = (url.searchParams.get('title') || '').trim()
  if (!title) return json(res, 400, { error: 'no title' })
  try {
    // Тот же кэш, что у /yt-url: повторное включение и перемотка не ходят в yt-dlp.
    const ckey = ytDirectKey(artist, title, ytId)
    const cached = ytUrlCache.get(ckey)
    if (cached && Date.now() - cached.at < 3 * 3600 * 1000) {
      res.writeHead(302, { Location: '/audio?u=' + encodeURIComponent(cached.url), 'Cache-Control': 'no-store' })
      return res.end()
    }
    const direct = await ytDirect(artist, title, YT_PRIO_PLAY, ytId)
    if (ytUrlCache.size > 300) ytUrlCache.delete(ytUrlCache.keys().next().value)
    ytUrlCache.set(ckey, { ...ytUrlCache.get(ckey), url: direct, at: Date.now() })
    res.writeHead(302, { Location: '/audio?u=' + encodeURIComponent(direct), 'Cache-Control': 'no-store' })
    return res.end()
  } catch (e) {
    return json(res, 502, { error: String((e && e.message) || e).slice(0, 140) })
  }
}

if (url.pathname === '/yt-audio') {
  markPlayback()
  // Время до первого байта (резолв yt-dlp + кэш), а не всей отдачи трека.
  const ytT0 = Date.now()
  let ytMarked = false
  const markYtFirst = () => {
    if (ytMarked) return
    ytMarked = true
    perf.record('yt-audio', Date.now() - ytT0)
  }
  if (typeof res.write === 'function') {
    const write = res.write.bind(res)
    res.write = (...args) => { markYtFirst(); return write(...args) }
  }
  if (typeof res.end === 'function') {
    const end = res.end.bind(res)
    res.end = (...args) => { markYtFirst(); return end(...args) }
  }
  let artist = (url.searchParams.get('artist') || '').trim()
  const title = (url.searchParams.get('title') || '').trim()
  if (!title) return json(res, 400, { error: 'no title' })
  // Трек реально отдан плееру — снимаем старый бан. Одного снятия в конце
  // мало: прогрессивная отдача и followWarm пишут ответ сами и выходят раньше.
  if (req.method === 'GET' && !url.searchParams.has('prepare') && !url.searchParams.has('probe')) {
    res.once('finish', () => {
      if (res.statusCode >= 200 && res.statusCode < 300 && !res.destroyed) unplayableWave.remove(artist, title)
    })
  }
  const audioDir = path.join(audioCacheDir(), 'yt')
  fs.mkdirSync(audioDir, { recursive: true })
  // Качество входит в ключ: иначе «Эконом» и «Высокое» делили один файл.
  if (url.searchParams.get('exactRecording') === '1' && !ytId) {
    return json(res, 404, { error: 'Запись не подтверждена' })
  }
  const quality = url.searchParams.get('q') === 'eco' ? 'eco' : 'high'
    let key = ytFileKey(artist, title, quality, ytId)
    let file = ytCachePath(audioDir, key, ytId, () => resolveCache[(artist + '|' + title).toLowerCase()]?.id)
    // Только пара исполнителей, без изменения названия, версии или качества.
    // Сначала собственный кэш; чужой файл никогда не удаляем при конфликте ID.
    if (!ytId && !ytDownloading.has(key) && !ytWarming.has(key) && !fs.existsSync(file)) {
      const pair = /^([^,&]+?)(, | & )([^,&]+)$/.exec(artist)
      if (pair) {
        const alt = pair[1] + (pair[2] === ', ' ? ' & ' : ', ') + pair[3]
        const altKey = ytFileKey(alt, title, quality, null)
        const altBusy = ytDownloading.has(altKey) || ytWarming.has(altKey)
        const wanted = resolveCache[(artist + '|' + title).toLowerCase()]?.id
        const other = resolveCache[(alt + '|' + title).toLowerCase()]?.id
        const altFile = ytCachePath(audioDir, altKey, null, () => other)
        let verified = false
        if (!altBusy && cacheFileOk(altFile)) {
          try {
            const stamp = JSON.parse(fs.readFileSync(altFile + '.json', 'utf8'))
            verified = stamp.v === RESOLVE_VERSION && !!stamp.id && !stamp.adopted &&
              (!wanted || stamp.id === wanted) && (!other || stamp.id === other)
          } catch { /* Без паспорта не заимствуем файл. */ }
        }
        if (verified || (altBusy && (!wanted || wanted === other))) {
          artist = alt
          key = altKey
          file = altFile
        }
      }
    }
    // Не отдаём старый выбор, если известная длительность противоречит релизу.
    const resolvedKey = (artist + '|' + title).toLowerCase()
    const previous = resolveCache[resolvedKey]
    const availabilityOnly = url.searchParams.get('prepare') === 'availability'
    const checkingRelease = availabilityOnly || url.searchParams.get('prepare') === 'complete'
    const scKey = scReleaseKey(artist, title, quality)
    const diskReserve = localReserve(path.join(audioCacheDir(), 'sc'))
    // A verified complete reserve outranks an automatic primary with unknown completeness.
    const local = !ytId && diskReserve.find(scKey)
    if (url.searchParams.get('prepare') === 'local') {
      res.writeHead(local && !scDownloading.has(local) ? 204 : 404, {
        'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store',
      })
      return res.end()
    }
    if (local && !scDownloading.has(local)) {
      if (!checkingRelease) {
        if (url.searchParams.get('prepare') === '1' && req.headers.range) {
          res.setHeader('X-Mango-Complete', '1')
          res.setHeader('Access-Control-Expose-Headers', 'Content-Range, X-Mango-Complete')
        }
        unplayableWave.remove(artist, title)
        return streamFile(res, req, local)
      }
      res.writeHead(204, { 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' })
      return res.end()
    }
    if (url.searchParams.get('localOnly') === '1') return json(res, 404, { error: 'Локальная копия недоступна' })
    let wrongDuration = false
    if (!ytId && previous?.dur && !ytDownloading.has(key) && !ytWarming.has(key) &&
        (!checkingRelease || releaseRefs.get(scReleaseKey(artist, title, 'metadata'))?.until > Date.now())) {
      const release = await releaseRef(artist, title)
      if (release && Math.abs(previous.dur - release.duration) > 3) {
        if (checkingRelease) {
          res.writeHead(404, { 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' })
          return res.end()
        }
        if (resolveCache[resolvedKey] === previous) {
          delete resolveCache[resolvedKey]
          ytUrlCache.delete(ytDirectKey(artist, title, null))
          wrongDuration = true
        }
      }
    }
    // Резерв не подменяет явный ID или файл YouTube. Разрешаем только опубликованный результат.
    const readySc = (reset = false) => {
      if (ytId || fs.existsSync(file)) return null
      const hit = scPickCache.get(scKey)
      if (!hit?.published || Date.now() - hit.at >= 6 * 3600 * 1000) return null
      if (reset && !hit.verified) return null
      if (!(hit.verified && (hit.ageRejected || reset)) && (ytWarming.has(key) || ytDownloading.has(key))) return null
      const candidate = scCacheFile(hit.url)
      return !scDownloading.has(candidate) && cacheFileOk(candidate) ? candidate : null
    }
    const preparedSc = readySc()
    if (availabilityOnly) {
      const missing = !ytId && !preparedSc && !fs.existsSync(file) && !ytDownloading.has(key) &&
        !ytWarming.has(key) && unavailableAudio.has(scKey)
      res.writeHead(missing ? 424 : 204, { 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' })
      return res.end()
    }
    if (preparedSc) {
      if (url.searchParams.get('prepare') !== 'complete') {
        unplayableWave.remove(artist, title)
        return streamFile(res, req, preparedSc)
      }
      res.writeHead(204, { 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' })
      return res.end()
    }
    // Точный трек из Яндекса пробуем ДО проверки недоступности и до ожидания
    // YouTube-загрузки. Раньше блок стоял после раннего 424 и пропускался, если трек уже стоял в загрузке:
    // если трек уже грелся через YouTube, плеер молча ждал 14+ секунд bot-check
    // и падал в 502, хотя тот же трек в Яндексе доступен за 0.3 с.
    if (artist && !ytId && !url.searchParams.has('prepare') && !checkingRelease && !fs.existsSync(file) && !res.destroyed) {
      let expired = false
      // У старых карточек истории не всегда сохранён ymId. Не меняем явно выбранное видео.
      const lookup = async () => {
        const query = artist.replace(/\s*[,&]\s*/g, ' ') + ' ' + title
        const rows = url.searchParams.get('ymMiss') === query ? [] : await ymSearch(query)
        let match = ymAudioMatch(rows, artist, title)
        if (!match && !expired && !res.destroyed) {
          const lead = artist.split(/\s*[,;&]\s*/)[0]
          const altQ = (lead + ' ' + stripEditionSuffix(title)).trim()
          if (altQ && altQ !== url.searchParams.get('ymMiss') && altQ.toLowerCase() !== (artist + ' ' + title).trim().toLowerCase()) {
            match = ymAudioMatch(await ymSearch(altQ), artist, title)
          }
        }
        if (match && !expired && !res.destroyed) return (await ymStreamUrl(match.id)).url
      }
      let timer
      // При старте из поиска или истории /wave мог ещё не прогреть Python.
      if (!ytExtractors.has('play') && extractorScript()) extractor(YT_PRIO_PLAY).warm().catch(() => {})
      const target = await Promise.race([lookup().catch(() => null),
        new Promise(resolve => { timer = setTimeout(() => resolve(null), 2200) })]).finally(() => { expired = true; clearTimeout(timer) })
      if (res.destroyed) return
      if (target && await proxyAudio(target, true) !== false) {
        unplayableWave.remove(artist, title)
        deliveryEvent('ym-exact')
        return
      }
    }

    // Готовые файлы и активные загрузки важнее временного промаха.
    if (!ytId && !fs.existsSync(file) && !ytDownloading.has(key) && !ytWarming.has(key) &&
        unavailableAudio.has(scKey, !checkingRelease && url.searchParams.get('retry') === '1')) {
      return json(res, 424, { error: 'Трек временно недоступен' })
    }
    // Начинаем скачивание только при независимом подтверждении точного релиза.
    if (!ytId && !url.searchParams.has('prepare') && !fs.existsSync(file)) {
      let publish
      req.earlyReserve = new Promise(resolve => { publish = resolve })
      const timer = setTimeout(() => {
        if (!res.headersSent && !res.destroyed && !fs.existsSync(file)) {
          req.scProbe = sharedScLookup(artist, title, quality, true)
          req.scProbe?.then(async target => {
            const hit = scPickCache.get(scKey)
            if (!target || !hit?.verified || hit.url !== target || res.headersSent || res.destroyed || fs.existsSync(file)) return
            const ready = await ensureScFile(target)
            if (cacheFileOk(ready)) {
              hit.published = true
              diskReserve.publish(scKey, ready)
              if (!res.headersSent && !res.destroyed && !fs.existsSync(file)) publish({ file: ready })
            }
          }).catch(() => {})
        }
      }, /, | & /.test(artist) && !previous?.id ? 1000 : 3000)
      timer.unref?.()
      res.once('close', () => clearTimeout(timer))
    }
    // Дожидаемся только имеющейся записи. Проверка не запускает загрузку при промахе.
    if (url.searchParams.get('prepare') === 'complete') {
      const trace = url.searchParams.get('trace')
      const foreground = validTrace(trace)
      const ageRejected = () => foreground && ageRejectedPlayback.get(trace) === key
      let writing = pendingYtFile(key, foreground)
      // Полная проверка должна запускать холодную загрузку сама. Раньше она
      // только ждала уже существующий warm/download и сразу возвращала 404,
      // поэтому первый клик после промаха никогда не создавал файл.
      if (!writing && !ytId && !ageRejected() && !cacheFileOk(file)) {
        writing = warmFile(key, artist, title, file, quality, ytId)
      }
      let delivery
      if (writing) {
        let timer
        try {
          delivery = await Promise.race([writing.delivery || writing, new Promise(resolve => { timer = setTimeout(resolve, 14000) })])
        } catch { /* Проверяем опубликованный файл ниже. */ }
        finally { clearTimeout(timer) }
      }
      if (res.destroyed || res.writableEnded) return
      // Таймаут проверки не означает, что запись закончилась ошибкой.
      const pending = ytWarming.has(key) || ytDownloading.has(key)
      const wanted = ytId || resolveCache[(artist + '|' + title).toLowerCase()]?.id
      const published = !pending && ytCachePath(audioDir, key, ytId, () => wanted)
      let status = pending ? 202 : cacheFileOk(published) ? 204 : 404
      // Пока ждали запись, поиск мог завершиться подтверждённым промахом.
      if (status === 404 && !ytId) {
        if (readySc()) status = 204
        else if (unavailableAudio.has(scKey)) status = 424
      }
      if (status === 404 && (ageRejected() || delivery?.code === 'YT_AGE_REQUIRED')) {
        return json(res, 403, { code: 'YT_AGE_REQUIRED' })
      }
      if (status === 204 && !ytId && cacheFileOk(published)) {
        try {
          const stamp = JSON.parse(fs.readFileSync(published + '.json', 'utf8'))
          if (!stamp || (stamp.v != null && stamp.v !== RESOLVE_VERSION) ||
              (wanted && stamp.id && stamp.id !== wanted)) status = 404
        } catch { /* Старые файлы без паспорта обрабатываются так же, как при Play. */ }
      }
      res.writeHead(status, { 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' })
      return res.end()
    }
  // Файл мог быть скачан по неверно выбранному ролику (см. паспорт в finish).
  // Тогда под правильным именем лежит чужая песня, и отдавать её нельзя.
  // Качается прямо сейчас — файл не трогаем, даже если он ещё меньше порога.
  const foreground = req.method === 'GET' && !url.searchParams.has('prepare') && !url.searchParams.has('probe')
  const ytBusy = !!pendingYtFile(key, foreground)
  deliveryEvent(ytBusy ? 'pending' : fs.existsSync(file) ? 'cache-present' : 'cold')
  if (!ytBusy && dropBadCacheFile(file)) {
    // Пустой файл удалён — идём обычным путём, ниже сработает скачивание.
  } else if (!ytBusy && fs.existsSync(file)) {
    let stale = false
    try {
      const stamp = JSON.parse(fs.readFileSync(file + '.json', 'utf8'))
      const want = ytId ? {id:ytId} : resolveCache[(artist + '|' + title).toLowerCase()]
      // Версия ранжировщика в паспорте: если правила выбора менялись, старый
      // файл мог быть скачан по неверному ролику — перекачиваем.
      //
      // Отсутствие версии — это НЕ «чужой ролик», а «паспорт писал не тот код».
      // Замер 2026-12-06: скрипт дозаполнения громкости перезаписал паспорта
      // без id и v, проверка сочла устаревшими 82 файла из 117, хаб снёс их
      // и начал качать заново — приложение минуту молчало. Сверяем версию,
      // только если она записана.
      const versionKnown = stamp && stamp.v !== undefined && stamp.v !== null
      stale = !stamp
        || (!ytId && versionKnown && stamp.v !== RESOLVE_VERSION)
        || Boolean(want && want.id && stamp.id && stamp.id !== want.id)
    } catch {
      // Паспорта нет — файл скачан до этой правки. Не считаем его битым:
      // иначе первый же запуск сносит весь кэш и треки перестают влезать
      // в бюджет. Просто поверим файлу и ниже запишем паспорт.
      stale = false
    }
    if (wrongDuration || stale) {
      try { fs.rmSync(file, { force: true }); fs.rmSync(file + '.json', { force: true }) } catch { /* ignore */ }
      if (ytId && fs.existsSync(file)) return json(res, 502, { error:'wrong cached video' })
      file = path.join(audioDir, key + '.m4a')
      console.log('[yt] кэш устарел: ' + artist + ' - ' + title)
    }
    // Паспорта нет — НЕ трогаем файл. Замер 2026-12-06: агрессивная проверка
    // удалила весь кэш (353 МБ, 106 файлов), и половина треков перестала
    // влезать в бюджет 14 с — пользователь получил 504 там, где раньше играло
    // за 0.17 с. Отсутствие паспорта значит лишь «скачан до этой правки»,
    // а не «скачан неправильно». Сверяем только когда паспорт есть.
    if (stale === false && !fs.existsSync(file + '.json')) {
      // Первый прогон: записываем паспорт по текущему выбору, чтобы дальше
      // расхождение ловилось. Сам файл считаем доверенным.
      const cur = ytId ? {id:ytId} : resolveCache[(artist + '|' + title).toLowerCase()]
      try {
        // Сохраняем замер громкости, если он уже был: иначе потеряем его.
        let prev = {}
        try { prev = JSON.parse(fs.readFileSync(file + '.json', 'utf8')) } catch { prev = {} }
        const stamp = { ...prev, v: RESOLVE_VERSION, adopted: true }
        if (cur && cur.id) stamp.id = cur.id
        fs.writeFileSync(file + '.json', JSON.stringify(stamp))
      } catch { /* ignore */ }
    }
  }
  if (ytBusy || !cacheFileOk(file)) {
    const videoId = url.searchParams.get('ytId')
    // Трек может уже качаться: прогревом (/yt-warm) или вторым запросом браузера.
    // Ждём тот же промис — второй yt-dlp не запускаем, но и не отвечаем 503:
    // на 503 <audio> кидает MEDIA_ERR_SRC_NOT_SUPPORTED и трек молча пропускается.
    let pending = pendingYtFile(key, foreground)
    if (!pending && url.searchParams.get('prepare') === '1') {
      pending = warmFile(key, artist, title, file, quality, videoId)
      // Короткая очередь только для фоновых проверок. Не блокируем ручной Play.
      if (!pending) {
        // Дадим уже начатой загрузке завершиться. 2 с + 14 с загрузки оставляют
        // минимум 2 с из 18 с клиента на декодирование. Play в эту очередь не входит.
        const until = Date.now() + 2000
        globalThis.__ytPrepareWaiters = (globalThis.__ytPrepareWaiters || 0) + 1
        try {
          while (!pending && Date.now() < until) {
            await new Promise(resolve => setTimeout(resolve, 50))
            if (res.destroyed || res.writableEnded) return
            pending = ytDownloading.get(key) || ytWarming.get(key)
            if (!pending && cacheFileOk(file)) pending = Promise.resolve(file)
            if (!pending && Date.now() < until) pending = warmFile(key, artist, title, file, quality, videoId)
          }
        } finally {
          globalThis.__ytPrepareWaiters--
        }
        if (!pending) return json(res, 503, { busy: true })
      }
    }
    // Быстрый путь: ссылка уже известна (прогрев или прошлое прослушивание) —
    // отдаём байты по мере скачивания, не дожидаясь файла целиком.
    // Прогрессивная отдача умеет только «с начала файла». Если браузер просит
    // кусок с середины (перемотка), идём обычным путём: дождёмся файла и отдадим
    // точный Range, иначе он получит 206 с чужим диапазоном и сломает seek.
    const rangeAsk = req.headers.range || ""
    // Ограниченный Range нельзя отдавать как поток всего файла.
    const wantsFromStart = !rangeAsk || /^bytes=0-$/i.test(rangeAsk)
    if (!pending && wantsFromStart && Number(process.env.YT_PROGRESSIVE ?? 1) === 1) {
      const ckey = ytDirectKey(artist, title, videoId)
      const cached = ytUrlCache.get(ckey)
      const fresh = cached && Date.now() - cached.at < 3 * 3600 * 1000 ? cached.url : ''
      // Только с готовой ссылкой. Гонка «получить ссылку за 6 с, иначе обычный
      // путь» оказалась вредной: когда прогрев ещё не дошёл, эти 6 с тратились
      // впустую и складывались с обычным путём (в приложении выходило 11 и 20 с
      // вместо 4-6). Прогрев и так заполняет кэш на видимую волну.
      const resolved = videoId && globalThis.__ytWebmUntil?.get(videoId) > Date.now() ? '' : fresh
      if (resolved) {
        // Прогрессивная отдача — тот путь, которым играет приложение. Раньше он
        // не логировался вообще (только ошибки), поэтому «10 секунд на первом
        // треке» в логе не было видно: запись создавал лишь обычный путь.
        const tProg = Date.now()
        let firstByteAt = 0
        const prog = (async () => {
          let url = resolved
          let r
          try {
            r = await streamToResponse(url, file, res, { timeout: 30000, headers: cached?.headers || null, onFirstByte: () => { firstByteAt = Date.now() - tProg } })
          } catch (e) {
            // 503 от CDN или молчание дольше headerTimeout — ссылка протухла
            // либо сервер тормозит. Одна повторная выдача дешевле полного пути
            // yt-dlp с поиском (1.4 с против 5-6 с). Замер 2026-12-06: без
            // срока на заголовки один такой трек стоил 9.9 с тишины.
            if (res.headersSent) throw e
            const why = e.httpStatus ? 'http-' + e.httpStatus : /не ответил за/.test(e.message) ? 'headers-timeout' : 'stream-failed'
            console.log('[yt-attempt]', JSON.stringify({trace:playback.getStore()?.trace,stage:'cached-m4a',status:why,elapsedMs:Date.now()-tProg}))
            ytUrlCache.delete(ckey)
            // Медленная нода: та же подписанная ссылка на соседнем rr-хосте
            // часто живая. Пробуем два зеркала с коротким сроком на заголовки,
            // прежде чем уходить в холодное извлечение и полную закачку:
            // иначе один молчащий хост стоил 2 с таймаута + 8 с холодного пути.
            if (why === 'headers-timeout' || e?.code === 'ECONNRESET' || e?.code === 'ESLOWNODE') {
              for (const mUrl of ytMirrorUrls(resolved).slice(0, 2)) {
                if (res.headersSent) break
                try {
                  r = await streamToResponse(mUrl, file, res, { timeout: 30000, headerTimeout: 1400, headers: cached?.headers || null, onFirstByte: () => { firstByteAt = Date.now() - tProg } })
                  evictYtCache(path.dirname(file))
                  const total = Date.now() - tProg
                  console.log('[yt] ' + artist + ' - ' + title + ': ' + total + 'ms ' + JSON.stringify({ mode: 'progressive-mirror', firstByte: firstByteAt, host: new URL(mUrl).host }))
                  return r
                } catch (mErr) { if (res.headersSent) throw mErr }
              }
            }
            // Молчание CDN — не протухшая ссылка, а медленный хост. Вторая
            // такая же попытка с новой ссылкой снова повиснет и добавит ещё
            // столько же: замер 2026-12-06 дал 4 + 4 с ожидания и 11.7 с на
            // трек вместо 9.9. Поэтому при таймауте сразу уходим в обычный
            // путь (параллельные Range-запросы), а переизвлекаем ссылку только
            // когда CDN ответил ошибкой.
            if (why === 'headers-timeout') throw e
            const tRe = Date.now()
            url = await ytDirect(artist, title, YT_PRIO_PLAY, videoId)
            const reMs = Date.now() - tRe
            r = await streamToResponse(url, file, res, { timeout: 30000, headers: ytUrlCache.get(ckey)?.headers || null, onFirstByte: () => { firstByteAt = Date.now() - tProg } })
            const total = Date.now() - tProg
            if (total > 2500 || firstByteAt > 1000) console.log('[yt] ' + artist + ' - ' + title + ': ' + total + 'ms ' + JSON.stringify({ mode: 'progressive-retry', why, firstByte: firstByteAt, reextract: reMs }))
            evictYtCache(path.dirname(file))
            return r
          }
          evictYtCache(path.dirname(file))
          const total = Date.now() - tProg
          if (total > 2500 || firstByteAt > 1000) console.log('[yt] ' + artist + ' - ' + title + ': ' + total + 'ms ' + JSON.stringify({ mode: 'progressive', firstByte: firstByteAt }))
          return r
        })()
        ytDownloading.set(key, prog)
        prog.catch(() => {}).finally(() => ytDownloading.delete(key))
        try {
          await prog
          return
        } catch (e) {
          // Заголовки уже ушли — браузеру помочь нельзя, пусть сам повторит.
          if (res.headersSent) { try { res.destroy() } catch { /* уже закрыт */ } return }
          // До заголовков: битый файл убираем и идём обычным путём.
          try { fs.rmSync(file, { force: true }) } catch { /* нет файла */ }
          if (fresh) ytUrlCache.delete(ckey)
          console.log('[yt] прогрессив не вышел:', e.httpStatus || 'stream-failed')
          if (e?.code === 'ECONNRESET' && !res.destroyed && !url.searchParams.has('prepare')) {
            const reserve = readySc(true)
            if (reserve) return streamFile(res, req, reserve)
          }
        }
      }
    }
    if (!pending) {
      // Холодный трек играет прогрессивно, как и прогретый: sink получает
      // ссылку и сразу отдаёт байты в ответ, а файл пишется по ходу. Раньше
      // первый байт приходил ровно с концом закачки (замер: 4.9 с на трек,
      // при том что ссылка была на 1.5 с) — человек слушал тишину вдвое дольше
      // нужного. Только для запросов «с начала»: перемотка требует точный Range.
      const coldSink = wantsFromStart && Number(process.env.YT_PROGRESSIVE ?? 1) === 1
        ? async (url, options) => {
            if (res.headersSent) return false
            const tCold = Date.now()
            let fb = 0
            await streamToResponse(url, file, res, {
              timeout: 30000,
              ...options,
              onFirstByte: () => { coldSink.started = true; fb = Date.now() - tCold },
            })
            const total = Date.now() - tCold
            if (total > 2500 || fb > 1000) console.log('[yt] ' + artist + ' - ' + title + ': ' + total + 'ms ' + JSON.stringify({ mode: 'progressive-cold', firstByte: fb }))
            return true
          }
        : null
      if (coldSink) {
        coldSink.response = res
        coldSink.trace = req.deliveryTrace
        if (!videoId && !url.searchParams.has('prepare')) coldSink.race = raceCold
      }
      pending = ytDownload(artist, title, file, quality, YT_PRIO_PLAY, coldSink, null, videoId)
      ytDownloading.set(key, pending)
      pending.catch(() => {}).finally(() => { if (ytDownloading.get(key) === pending) ytDownloading.delete(key) })
    }
    const preparing = url.searchParams.get('prepare') === '1'
    const stopFollowing = pending.warm && req.method === 'GET'
      && (preparing ? /^bytes=0-4095$/i.test(rangeAsk) : wantsFromStart)
      && Number(process.env.YT_PROGRESSIVE ?? 1) === 1
      ? followWarm(pending.warm, res, Boolean(rangeAsk), preparing) : null
    // Весь путь трека (YouTube → SoundCloud → файл) в одном бюджете.
    // Замер 2026-12-05: у трека с мёртвыми роликами ожидание доходило до 48 и
    // 113 секунд, а после провала YouTube начинался ещё и поиск на SoundCloud —
    // уже без всякого лимита. Человек за это время уходит. Поэтому: жёсткий
    // срок, и при его истечении честный 504 с флагом warming, а докачка
    // продолжается в фоне — повторный клик по тому же треку будет мгновенным.
    const budget = Number(process.env.YT_AUDIO_BUDGET || 26000)
    const until = Date.now() + budget
    let deadline = null
    const guard = new Promise((resolve) => {
      deadline = setTimeout(() => resolve('__timeout'), budget)
      deadline.unref?.()
    })
    const work = (async () => {
      try {
        let completed
        try {
          completed = await pending
        } catch (error) {
          // Клик мог присоединиться к прогреву за мгновение до его таймаута.
          // После остановки писателя даём одну общую попытку в остатке бюджета Play.
          if (!pending.warm || preparing || pending.warm.started || error?.code !== 'YT_QUEUE_EXPIRED' ||
              res.headersSent || res.destroyed || Date.now() >= until) throw error
          stopFollowing?.()
          let retry = ytDownloading.get(key)
          if (!retry) {
            retry = ytDownload(artist, title, file, quality, YT_PRIO_PLAY, null, null, videoId, until)
            ytDownloading.set(key, retry)
            retry.catch(() => {}).finally(() => { if (ytDownloading.get(key) === retry) ytDownloading.delete(key) })
          }
          completed = await retry
        }
        return { file: typeof completed === 'string' && completed.endsWith('.webm') ? completed : file }
      } catch (e) {
        if (videoId) {
          const reason = e?.unavailableReason
          if (reason === 'age') return { error: 'YouTube требует подтверждение возраста', status: 403, code: 'YT_AGE_REQUIRED' }
          if (reason === 'region') return { error: 'Ролик недоступен в вашем регионе', status: 403 }
          if (reason === 'rights') return { error: 'Ролик заблокирован правообладателем', status: 403 }
          if (reason === 'unavailable') return { error: 'Ролик недоступен на YouTube', status: 404 }
          if (e?.code === 'NO_ORIGINAL') return { error: 'Не определена оригинальная дорожка', status: 502 }
          return { error: 'Не удалось загрузить выбранный ролик. Повторите позже', status: 502 }
        }
        if (Date.now() >= until || res.headersSent || res.destroyed) return { error: 'Истёк срок запуска', status: 504 }
        // YouTube не отдал — пробуем SoundCloud, прежде чем сдаваться.
        //
        // Со своим сроком, а не «сколько получится». scSearch внутри ходит в
        // yt-dlp с таймаутом 45 с, то есть один медленный SoundCloud съедал
        // весь бюджет и превращал честное «не нашлось» в 504 «грею, попробуй
        // ещё». Повтора не будет: трека нет ни там, ни там. Замер 2026-12-12:
        // такой трек отдавал 504 три раза подряд, каждый раз по 14 с.
        deliveryEvent('soundcloud')
        const scBudget = Math.max(1000, Math.min(SC_FALLBACK_BUDGET_MS, until - Date.now() - 1500))
        const scUrl = await Promise.race([
          req.scProbe || sharedScLookup(artist, title, quality, false, scBudget),
          new Promise((r) => setTimeout(() => r(null), scBudget).unref?.()),
        ])
        if (!scUrl) {
          if (scUrl === '' && e?.unavailableReason === 'age') {
            return { error: 'YouTube требует подтверждение возраста; запасная запись не найдена', status: 403, code: 'YT_AGE_REQUIRED' }
          }
          const cleanMiss = e?.message === NO_MATCH && (YT_SEARCH_SOURCE === 'video' || Date.now() >= ytmState.downUntil)
          // Подтверждённое «нет ни на YouTube, ни на SoundCloud» (оба источника
          // ответили) — не временный сбой: такой трек надолго убираем из волны.
          const dead = scUrl !== null && isDefinitiveMiss(e)
          if (unavailableAudio.record(scKey, cleanMiss, scUrl === null) || dead) {
            if (dead) unplayableWave.add(artist, title, { dead: true })
            else unplayableWave.add(artist, title)
            return { error: 'Трек временно недоступен', status: 424 }
          }
          if (scUrl === null) {
            return { error: 'Резервный поиск не ответил. Повторите попытку', status: 503 }
          }
          // Ни YouTube, ни SoundCloud не дали подходящей записи (bot-check, нет
          // полной версии). Убираем трек из волны на сутки, не объявляя мёртвым
          // навсегда: при ручном поиске он по-прежнему пробуется.
          unplayableWave.add(artist, title)
          return { error: 'Не удалось получить подходящую запись с YouTube или SoundCloud', status: 502 }
        }
        if (Date.now() >= until || res.headersSent || res.destroyed) return { error: 'Истёк срок запуска', status: 504 }
        const scFile = await ensureScFile(scUrl).catch(() => null)
        if (!scFile) {
          unplayableWave.add(artist, title)
          return { error: 'Не удалось загрузить резервную запись', status: 502 }
        }
        const selected = scPickCache.get(scKey)
        if (selected?.url === scUrl && cacheFileOk(scFile)) {
          selected.published = true
          if (selected.verified) diskReserve.publish(scKey, scFile)
          if (selected.verified && e?.unavailableReason === 'age') selected.ageRejected = true
        }
        return { file: scFile }
      }
    })()
    // .catch до .finally: отклонённый pending иначе даёт необработанный rejection,
    // и хаб падает целиком (проверено на exhale).
    // Ошибка YouTube завершает writing раньше, чем резерв определяет статус трека.
    pending.delivery ??= work
    work.catch(() => {})
    let outcome
    const queue = pending.playQueue
    if (queue) queue.waiters++
    try {
      // Уход клиента до заголовков тоже завершает race: иначе ушедший плеер держит слот queue.waiters до 14 с.
      outcome = await waitForDelivery(Promise.race(req.earlyReserve ? [work, guard, req.earlyReserve] : [work, guard]), res)
    } finally {
      if (queue) queue.waiters--
      if (deadline) clearTimeout(deadline)
      if (!res.headersSent) stopFollowing?.()
    }
    // Ушедший плеер уже не ждёт ответа. Раньше его запрос до 14-с guard держал поиск в очереди:
    // невостребованные поиски и экстракции конкурировали с текущим треком за CDN и давали 403.
    // Если слушателей не осталось и передача байтов не начата — снимаем только поиск.
    // Начатую закачку (queue.started) не трогаем: она докачивается в кэш для следующего запуска.
    if (outcome === CLIENT_GONE) {
      if (queue && !queue.waiters && !queue.started) {
        queue.expired = true
        queue.controller?.abort()
        if (ytDownloading.get(key) === pending) ytDownloading.delete(key)
      }
      return
    }
    // Прогрессивная отдача уже владеет ответом, даже если замер громкости ещё идёт.
    if (res.headersSent || res.destroyed) return
    if (outcome === '__timeout') {
      // Плеер повторяет 503 с задержкой. Переподключаемся к той же записи,
      // только если она ещё идёт; обычный Play сохраняет свой ответ 504.
      if (preparing && (ytWarming.get(key) === pending || ytDownloading.get(key) === pending)) {
        return json(res, 503, { busy: true, warming: true })
      }
      // Отменяем только поиск первой ссылки без слушателей, не передачу аудио.
      if (queue && !queue.waiters && !queue.started) {
        queue.expired = true
        queue.controller?.abort()
        if (ytDownloading.get(key) === pending) ytDownloading.delete(key)
        return json(res, 504, { error: 'трек не успел за ' + budget + ' мс', warming: false })
      }
      return json(res, 504, { error: 'трек не успел за ' + budget + ' мс', warming: true })
    }
    if (outcome.error) {
      const trace = url.searchParams.get('trace')
      if (outcome.code === 'YT_AGE_REQUIRED' && validTrace(trace)) {
        if (ageRejectedPlayback.size >= 128) ageRejectedPlayback.delete(ageRejectedPlayback.keys().next().value)
        ageRejectedPlayback.set(trace, key)
      }
      return json(res, outcome.status || 502, { error: outcome.error, code: outcome.code })
    }
    if (typeof outcome.file === 'string' && outcome.file.endsWith('.webm')) file = outcome.file
    else if (outcome.file !== file) {
      unplayableWave.remove(artist, title)
      return streamFile(res, req, outcome.file)
    }
  }
  // Трек заиграл — снимаем старый бан, даже если он был записан по ошибке.
  unplayableWave.remove(artist, title)
  return sendPublishedAudio(req, res, url, key, file)
}

function sendPublishedAudio(req, res, url, key, file) {
  let stat
  try { stat = fs.statSync(file) } catch { return json(res, 404, { error: 'нет файла' }) }
  const type = file.endsWith('.webm') ? 'audio/webm' : 'audio/mp4'
  const size = stat.size
  const send = (start, end) => {
    const stream = fs.createReadStream(file, { start, end })
    stream.on('error', () => { try { res.destroy() } catch { /* ignore */ } })
    res.on('close', () => stream.destroy())
    stream.pipe(res)
  }
  const range = req.headers.range
  if (range) {
    const m = /^bytes=(\d*)-(\d*)$/i.exec(range.trim())
    const suffix = m && !m[1] && m[2]
    const start = suffix ? Math.max(0, size - Number(m[2])) : Number(m?.[1] || 0)
    const end = !suffix && m?.[2] ? Math.min(size - 1, Number(m[2])) : size - 1
    if (!m || (!m[1] && !m[2]) || start >= size || end < start) {
      res.writeHead(416, { 'Content-Range': 'bytes */' + size })
      res.end()
      return
    }
    res.writeHead(206, { 'Access-Control-Allow-Origin': '*',
      'Content-Type': type,
      'Accept-Ranges': 'bytes',
      'Content-Range': 'bytes ' + start + '-' + end + '/' + size,
      // Только опубликованный файл /yt-audio. У префикса followWarm нет этой отметки.
      ...(url.searchParams.get('prepare') === '1' && !ytDownloading.has(key) && !ytWarming.has(key) ? {
        'X-Mango-Complete': '1',
        'Access-Control-Expose-Headers': 'Content-Range, X-Mango-Complete',
      } : {}),
      'Content-Length': end - start + 1,
      'Cache-Control': 'public, max-age=86400',
    })
    send(start, end)
    return
  }
  res.writeHead(200, { 'Access-Control-Allow-Origin': '*', 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Content-Length': size, 'Cache-Control': 'public, max-age=86400' })
  send(0, size - 1)
  return
}

/**
 * Фоновый резолв прямых ссылок для первых треков выдачи.
 *
 * Зачем. Первый резолв трека — это yt-dlp, 7 секунд (замер). Пока фронт
 * ждёт, играть нечего, и человек слышит либо тишину, либо 30-секундное
 * превью. Повторный запрос того же трека — 0.2 с, потому что URL уже в кэше.
 * Значит достаточно прогреть его, пока играет предыдущий трек: к моменту
 * клика ссылка готова, и задержка не видна.
 *
 * Ограничения: только треки без songId (у остальных файл на диске и резолв
 * не нужен), не больше YT_WARM_MAX за раз и не больше YT_WARM_PARALLEL
 * одновременно — иначе yt-dlp съест процессор и сеть у самой волны.
 */
// Сколько первых треков волны греть сразу. 2 — потому что играет один, а
// следующий нужен через минуты. Греем именно файлы и с низким приоритетом:
// запрос на воспроизведение обгоняет прогрев в очереди.

/**
 * Фоновый прогрев ССЫЛОК следующих треков.
 *
 * Что было не так (замер 2026-12-05). Прогрев складывал в кэш прямые ссылки,
 * а /yt-audio этот кэш не читал: он заново гонял поиск и yt-dlp. И грелось
 * шесть треков в два потока — канал уходил у того трека, который человек уже
 * слушает: холодный старт 6.3 с в тишине превращался в 21 с под прогревом.
 * Теперь греем ровно то, что просит /yt-audio (файл), по одному и уступая
 * дорогу реальному воспроизведению.
 */
function warmYtFiles(list, quality = 'high') {
  if (typeof ytWarmBackoff !== 'undefined' && ytWarmBackoff.blocked()) {
    console.log('[warm]', JSON.stringify({ skipped: true, reason: 'backoff', backoffMs: ytWarmBackoff.remaining(), failures: ytWarmBackoff.failures }))
    return
  }
  const targets = (Array.isArray(list) ? list : [])
    .filter((it) => it && !it.songId && it.artist && it.title)
    .slice(0, YT_WARM_MAX)
  if (!targets.length) return
  const audioDir = path.join(audioCacheDir(), 'yt')
  fs.mkdirSync(audioDir, { recursive: true })
  let running = 0
  let idx = 0
  const next = () => {
    if (idx >= targets.length) return
    if (running >= YT_WARM_PARALLEL) return
    // Воспроизведение важнее прогрева: пока в полёте живой запрос — ждём.
    if (ytDownloading.size > 0 || globalThis.__ytPrepareWaiters) { setTimeout(next, 1500).unref?.(); return }
    const it = targets[idx]
    idx += 1
    const videoId = it.ytId ?? /^yt:([A-Za-z0-9_-]{11})$/.exec(it.id)?.[1]
    if (videoId != null && !/^[A-Za-z0-9_-]{11}$/.test(videoId)) { next(); return }
    const q = quality === 'eco' ? 'eco' : 'high'
    const key = ytFileKey(it.artist, it.title, q, videoId)
    // Ключ обязан совпадать с качеством, в котором плеер потом попросит файл:
    // в «Экономе» прогрев high лёг бы в другой файл и не ускорил запуск.
    const file = ytCachePath(audioDir, key, videoId, () => resolveCache[(it.artist + '|' + it.title).toLowerCase()]?.id)
    if (cacheFileOk(file) || ytWarming.has(key)) { next(); return }
    const warmJob = warmFile(key, it.artist, it.title, file, q, videoId)
    if (!warmJob) return
    running += 1
    // Именно ФАЙЛ. Раньше здесь стоял ytDirect(), который добывал только
    // ссылку: файла не было, и холодный старт оставался 5 с на каждом треке.
    // Замер 2026-12-06: волна из 8 треков, 2.5 минуты прогрева — 4 готовых
    // файла, и все те, что успели послушать.
    // Срок на прогрев: без него зависшая задача держала слот навсегда,
    // running упирался в YT_WARM_PARALLEL, и прогрев тихо останавливался.
    // Замер 2026-12-06: 5 файлов из 8, остальные три потом играли нормально.
    let warmTimer = null
    const warmGuard = new Promise((resolve) => {
      warmTimer = setTimeout(() => resolve('__warmtimeout'), YT_WARM_TIMEOUT_MS)
      warmTimer.unref?.()
    })
    Promise.race([warmJob.catch(() => null), warmGuard])
      .then((r) => {
        if (r === '__warmtimeout') {
          console.log('[yt] прогрев не успел за ' + YT_WARM_TIMEOUT_MS + ' мс: ' + it.artist + ' - ' + it.title)
        }
      })
      .catch(() => { /* прогревать не вышло — обычный путь отработает */ })
      .finally(() => {
        if (warmTimer) clearTimeout(warmTimer)
        running -= 1
        next()
      })
  }
  next()
}
if (url.pathname === '/yt-url') {
  const artist = (url.searchParams.get('artist') || '').trim()
  const title = (url.searchParams.get('title') || '').trim()
  if (!title) return json(res, 400, { error: 'no title' })
  const key = ytDirectKey(artist, title, ytId)
  const hit = ytUrlCache.get(key)
  if (hit && Date.now() - hit.at < 3 * 3600 * 1000) return json(res, 200, { url: hit.url, cached: true })
  try {
    const u = await ytDirect(artist, title, YT_PRIO_PLAY, ytId)
    if (ytUrlCache.size > 300) ytUrlCache.delete(ytUrlCache.keys().next().value)
    ytUrlCache.set(key, { ...ytUrlCache.get(key), url: u, at: Date.now() })
    return json(res, 200, { url: u })
  } catch (e) {
    return json(res, 502, { error: String(e.message || e).slice(0, 200) })
  }
}

  if (url.pathname === '/local/similar') {
    try {
      const wantArtist = (url.searchParams.get('artist') || '').trim().toLowerCase()
      const wantTitle = (url.searchParams.get('title') || '').trim().toLowerCase()
      const limit = Number(url.searchParams.get('limit') || 12)
      const all = readFeatures()
      const rows = Object.entries(all).map(([key, x]) => ({ key, ...x }))
      const baseRow = rows.find((r) => r.title.toLowerCase() === wantTitle && r.artist.toLowerCase() === wantArtist)
        || rows.find((r) => r.title.toLowerCase() === wantTitle)
        || rows.find((r) => r.artist.toLowerCase() === wantArtist)
      if (!baseRow) return json(res, 200, { results: [], reason: 'no_vector' })
      const cos = (a, b) => {
        let d = 0, na = 0, nb = 0
        for (let i = 0; i < a.length; i++) { d += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i] }
        return d / Math.sqrt(na * nb || 1)
      }
      const results = rows
        .filter((r) => !(r.artist === baseRow.artist && r.title === baseRow.title))
        .map((r) => ({ artist: r.artist, title: r.title, file: r.file, score: Math.round(cos(baseRow.v, r.v) * 1000) / 1000 }))
        .sort((a, b) => b.score - a.score)
        .slice(0, limit)
      return json(res, 200, { base: { artist: baseRow.artist, title: baseRow.title }, results })
    } catch (e) {
      return json(res, 500, { error: e.message })
    }
  }

  // Похожие — по локальным векторам (бывший яндексовый /similar)
  if (url.pathname === '/similar') {
    const artist = (url.searchParams.get('artist') || '').trim()
    const title = (url.searchParams.get('title') || '').trim()
    const limit = Math.max(1, Math.min(50, Number(url.searchParams.get('limit') || 20) || 20))
    if (!artist && !title) return json(res, 200, { results: [], reason: 'need_artist_or_title' })
    try {
      const rows = featureRows()
      const la = artist.toLowerCase()
      const lt = title.toLowerCase()
      const base = rows.find((r) => r.artist.toLowerCase() === la && r.title.toLowerCase() === lt)
        || rows.find((r) => lt && r.title.toLowerCase() === lt)
        || rows.find((r) => la && r.artist.toLowerCase() === la)
      if (!base) return json(res, 200, { results: [], reason: 'no_vector' })
      let map = null
    try { map = await navidromeSongMap(600) } catch { map = null }
      const results = rows
        .filter((r) => !(r.artist === base.artist && r.title === base.title))
        .map((r) => ({ ...localItem(r, map), score: Math.round(cosV(base.v, r.v) * 1000) / 1000 }))
        .sort((a, b) => b.score - a.score)
        .slice(0, limit)
      return json(res, 200, { base: { artist: base.artist, title: base.title }, results })
    } catch (e) {
      return json(res, 500, { error: e.message })
    }
  }

  // Станции — локальные кластеры библиотеки (k=8), кэш 10 минут
  // Добор каталога по вкусу: запуск фоном, статус — отдельным запросом.
  if (req === catalogTickRequest) {
    const idle = await runCatalogJobs(GROW, TREND, growFromTaste, refreshTrending, 60000)
    const busy = () => GROW.running || TREND.running || publicSeed().running || globalThis.__embedderPaused ||
      libWarming.size || trackWarming.size || Date.now() - (globalThis.__playbackAt || 0) < 60000
    if (!idle || busy()) return
    const local = url => ['127.0.0.1','localhost','[::1]'].includes(new URL(url).hostname)
    if (!local(ND) || !local(EMBED_URL)) return
    const map = await navidromeSongMap()
    if (!map || busy() || !ndCache.songs?.length) return
    const library = loadLibVectors()
    if (!ndCache.songs.some(s => s.id && s.size !== 0 && !library[s.id])) return
    return analyzeLocal({
      songs: ndCache.songs, playlists: listCatalogPlaylists(), library,
      dim: matrixFor(getCatalog()).dim, warming: libWarming, busy,
      embed: id => embedTrackUrl(ND + '/stream?id=' + encodeURIComponent(id) + '&' + NDQ, true),
      save: () => { readPlaylistTaste.invalidate(); saveLibVectors() },
    })
  }
  if (url.pathname === '/grow' && req.method === 'POST') {
    const db = getCatalog()
    if (!db) return json(res, 503, { error: 'каталог недоступен' })
    if (GROW.running) return json(res, 200, { ok: true, already: true, ...GROW })
    growFromTaste(db).catch((e) => { GROW.last = String((e && e.message) || e).slice(0, 160) })
    return json(res, 200, { ok: true, started: true })
  }
  if (url.pathname === '/grow') {
    return json(res, 200, { ...GROW })
  }

  // Тренды: «популярно прямо сейчас». GET — состояние, POST — перекачать чарты.
  // Регионы по умолчанию: RU и KZ (русское), US и GB (мировое).
  //
  // Единственное место, которое пишет trend_rank и добавляет чартовые треки
  // в каталог. /charts — витрина для всех стран, она только читает (см. ниже).
  // Два механизма на одном источнике Apple, но разные задачи: витрина отвечает
  // «что в топе у этой страны», тренды — «что подмешать в волну».
  if (url.pathname === '/trending' && req.method === 'POST') {
    const db = getCatalog()
    if (!db) return json(res, 503, { error: 'каталог недоступен' })
    if (TREND.running) return json(res, 200, { ok: true, already: true, ...TREND })
    const raw = String(url.searchParams.get('regions') || '').trim()
    const regions = raw ? raw.split(',').map((x) => x.trim().toLowerCase()).filter(Boolean) : DEFAULT_REGIONS
    refreshTrending(db, { regions }).catch((e) => { TREND.last = String((e && e.message) || e).slice(0, 160) })
    return json(res, 202, { ok: true, started: true, regions })
  }

  if (url.pathname === '/trending') {
    const db = getCatalog()
    let live = []
    if (db) {
      try {
        live = db.prepare('SELECT id, artist, title, genre, trend_rank, trend_at FROM tracks WHERE trend_rank > 0 ORDER BY trend_rank LIMIT 60').all()
          .map((r) => ({ id: 'cat:' + r.id, artist: r.artist, title: r.title, genre: r.genre, rank: r.trend_rank, at: r.trend_at }))
      } catch { live = [] }
    }
    return json(res, 200, { ...TREND, live, regions: TREND.regions.length ? TREND.regions : DEFAULT_REGIONS, label: regionsLabel(TREND.regions.length ? TREND.regions : DEFAULT_REGIONS) })
  }

  if (url.pathname === '/charts/countries') {
    return json(res, 200, { results: COUNTRIES.map(c=>({...c,sources:countrySources(c.code)})) })
  }

  // Витрина «Популярное»: чарт одной страны по запросу, без записи в каталог.
  //
  // Это НЕ тот же путь, что /trending, и сведены они быть не могут:
  // витрина обслуживает все страны из COUNTRIES (24) по запросу пользователя,
  // а тренды — фоновая агрегация четырёх регионов, которая ещё и считает
  // векторы. Свести к одному значило бы эмбеддить 24 чарта каждые 6 часов
  // ради вкладки, куда заходят посмотреть топ-50 одной страны.
  //
  // Витрина кэширует каждый источник отдельно;
  // trend_rank в каталоге ставит исключительно refreshTrending.
  if (url.pathname === '/charts') {
    const country = normalizeCountry(url.searchParams.get('country'))
    const limit = Math.max(1, Math.min(100, Number(url.searchParams.get('limit') || 50) || 50))
    // Кэш свой, не общий searchCache: у чарта срок жизни час, а не десять минут,
    // и ключ должен учитывать лимит — 20 и 50 дают разные фиды.
    const chartCache = (globalThis.__chartCache ||= new Map())
    // Негативный кэш: если страна не отдалась, не ходим в сеть снова минуту.
    // Иначе каждый заход на вкладку = до 15 с ожидания из-за флапающего CDN.
    const chartFails = (globalThis.__chartFails ||= new Map())
    // Флаг noAi входит в ключ кэша: иначе чарт, закэшированный с фильтром,
    // отдавался бы и без него (и наоборот).
    const source = url.searchParams.get('source') || 'apple'
    if (source !== 'all' && !countrySources(country).includes(source)) return json(res,400,{error:'Источник недоступен для страны'})
    const key = source + ':' + country + ':' + limit + (wantsNoAi(url) ? '|noai' : '')
    const hit = chartCache.get(key)
    if (hit && Date.now() - hit.at < (hit.data.partial ? 60_000 : 3_600_000)) {
      return json(res, 200, { ...hit.data, cached: true })
    }
    const failed = chartFails.get(key)
    if (failed && Date.now() - failed.at < 60 * 1000) {
      // Сразу отвечаем ошибкой: пользователь уже видел, что не вышло.
      if (hit) return json(res, 200, { ...hit.data, cached: true, stale: true })
      return json(res, 502, { error: failed.error, country, countryName: countryName(country), retryIn: 60 })
    }
    markPlayback()
    const { items, error, updated, sources, partial } = await loadChart(country, source, limit)
    if (!items.length) {
      // Сеть до Apple флапает: лучше отдать старый чарт, чем пустой экран.
      chartFails.set(key, { at: Date.now(), error: error || 'чарт недоступен' })
      if (hit) return json(res, 200, { ...hit.data, cached: true, stale: true })
      return json(res, 502, { error: error || 'чарт недоступен', country, countryName: countryName(country), retryIn: 60 })
    }
    chartFails.delete(key)
    // updatedAt — когда Apple обновил свой фид, fetchedAt — когда мы сходили.
    // Без первого фронт не может показать честное «обновлено …».
    const data = { country, sources, partial, countryName: countryName(country), results: filterAiMarked(items, wantsNoAi(url)), updatedAt: Date.now(), feedUpdated: updated || '' }
    if (chartCache.size >= 100) chartCache.delete(chartCache.keys().next().value)
    chartCache.set(key, { at: Date.now(), data })
    return json(res, 200, data)
  }

  if (url.pathname === '/stations') {
    kickPlaylistWarm()
    const t0 = Date.now()
    try {
      const st = await localStations()
      return json(res, 200, { results: st.list, source: 'local' })
    } catch (e) {
      return json(res, 500, { error: e.message })
    } finally {
      perf.record('stations', Date.now() - t0)
    }
  }

  if (url.pathname === '/station') {
    const id = url.searchParams.get('id') || ''
    const limit = Math.max(1, Math.min(40, Number(url.searchParams.get('limit') || 20) || 20))
    // Догрузка станции: фронт перечисляет, что уже в очереди, и просим с запасом.
    const excluded = excludeSetOfParams(url.searchParams)
    const finishStation = (list) => capArtists(unplayableWave.filter(filterAiMarked(filterDisliked(list), wantsNoAi(url))), MAX_PER_ARTIST).slice(0, limit)
    // Убираем очередь до попарного сравнения кандидатов: размер порции
    // не должен расти вместе с историей воспроизведения.
    const want = excluded?.size ? Math.max(60, limit * 3) : 50
    const stationRank = (events, size, options) => {
      const extraExclude = new Set(options.extraExclude || [])
      if (excluded?.size) {
        const matrix = matrixFor(getCatalog())
        const stats = statsFor(matrix)
        if (!stats.idsByKey) {
          const index = new Map()
          for (const t of matrix.meta) {
            const key = waveKeyOf(t.artist, t.title)
            if (!index.has(key)) index.set(key, [])
            index.get(key).push(t.id)
          }
          stats.idsByKey = index
        }
        for (const key of excluded) {
          for (const id of stats.idsByKey.get(key) || []) extraExclude.add(id)
        }
      }
      return catalogWave(events, size, null, { ...options, extraExclude, backgroundRank: true })
    }
    const history = rankingEventsFor(readListen().events)
    const events = stationHistory(history, id)
    let affinity
    const order = stationOrder(eventsWithDislikes(history), id, t => {
      if (!t.id?.startsWith('cat:')) return 0
      if (!affinity) {
        const db = getCatalog(), taste = currentPlaylistTaste(db)
        if (!taste?.lists) affinity = () => 0
        else {
          const matrix = matrixFor(db), stats = statsFor(matrix)
          stats.stationIndex ??= new Map(matrix.meta.map((row, i) => [row.id, i]))
          const bonus = discoveryBonus(taste, matrix, history)
          affinity = cid => bonus[stats.stationIndex.get(cid)] || 0
        }
      }
      return affinity(Number(t.id.slice(4)))
    })
    const select = async (meta, items) => {
      const row = getCatalog().prepare('SELECT genre, release_year AS year, album FROM tracks WHERE id = ?')
      const local = items.flatMap(t => {
        const match = /^cat:(\d+)$/.exec(t.id)
        const info = match && row.get(Number(match[1]))
        return info ? [{ ...t, ...info }] : []
      })
      const fallback = () => {
        const band = tempoBand(meta)
        const years = meta.yearFrom ? [meta.yearFrom, meta.yearTo] : []
        const reserve = getCatalog().prepare(`
          SELECT id, artist, title, album, genre, release_year, preview_url, cover_url
          FROM tracks WHERE preview_url <> '' ${years.length ? 'AND release_year BETWEEN ? AND ?' : ''}
          ORDER BY id DESC LIMIT 6000
        `).all(...years).filter(r => {
          if (meta.kind === 'lang') return meta.langs.includes(trackLang(r.artist, r.title))
          if (!band) return true
          const bpm = tempoMap().get(trackKey(r.artist,r.title)) || tempoMap().get(r.id)
          return !bpm || (bpm >= band.minBpm && [0.5,1,2].some(k => Math.abs(bpm*k - band.target) <= TEMPO_FILTER_BPM))
        }).map(r => ({ ...catalogItem(r), genre: r.genre }))
        return pool(reserve)
      }
      function pool(rows) {
        if (meta.kind !== 'activity' || !meta.genres?.length) return rows
        const tempo = tempoMap()
        return activityPool(rows, meta.genres, t => tempo.get(trackKey(t.artist,t.title)) || tempo.get(Number(t.id.slice(4))))
      }
      return fillStation(meta, pool(local), limit, excluded, (list) => unplayableWave.filter(filterAiMarked(filterDisliked(list), wantsNoAi(url))), url.searchParams.get('start') === '1', order, fallback)
    }
    try {
      // Жанровые и деятельные станции: играем каталог, отфильтрованный по жанрам.
      // Порядок оставляем по близости к профилю — это осмысленнее перемешивания.
      // Настроение каталога: волна от центроида кластера, а не список из 49 файлов.
      let catalogReserve = []
      const mixOwn = async (sourceItems, meta, sleep) => {
        const noAi = wantsNoAi(url)
        let out = dropExcluded(filterAiMarked(sourceItems, noAi), excluded)
        // В активных жанрах/настроениях не ставим каталожные замедленные версии, если каталога и так хватает.
        if (!sleep && meta && /dance|electronic|workout|трениров|пробежк|party|вечеринк|hardstyle|phonk/i.test(meta.name || '')) {
          const noSlow = out.filter((t) => !slowedTitle(t.title))
          if (noSlow.length >= 8) out = noSlow
        }
        // На колыбельную станцию не подмешиваем свои песни, но разносим подряд идущих одного исполнителя (напр. FM STAR).
        if (!sleep && meta) {
          try {
            const metaName = String(meta.name || '')
            const metaId = String(meta.id || '')
            const coreActivity = ['activity:Для тренировки', 'activity:Пробежка', 'activity:Вечеринка', 'activity:Тяжёлое', 'activity:Рэп'].includes(metaId)
            const eraStation = Boolean(meta.yearFrom) || meta.kind === 'era' || metaId.startsWith('era:')
            const otherActivity = !coreActivity && (meta.kind === 'activity' || metaId.startsWith('activity:'))
            const softActivity = otherActivity && /спокойн|мечтательн|грусть|романтик|чтени/i.test(metaName)
            if (softActivity) {
              const cleanCat = out.filter((t) => !/dog music|music for dogs/i.test(String(t.artist || '') + ' ' + String(t.title || '')))
              if (cleanCat.length >= 8) out = cleanCat
            }
            const ownPool = await getYmPool()
            const tempo = tempoMap()
            const metaForOwn = (meta.kind === 'genre' || meta.kind === 'mood') && meta.name ? { ...meta, genres: [meta.name] } : meta
            const ownPicked = pickOwnTracks(metaForOwn, ownPool, {
              bpmOf: (t) => tempo.get(trackKey(t.artist, t.title)) || 0,
              excluded,
              allow: (t) => filterDisliked([t]).length > 0 && filterAiMarked([t], noAi).length > 0,
              limit: Math.max(40, limit * 2),
            })
            let ratio = ownPicked.length >= limit ? 0.7 : 0.55
            if (eraStation) ratio = 0.3
            else if (softActivity) ratio = 0.25
            else if (otherActivity) ratio = 0.3
            // Передаём всех кандидатов ownPicked, а долю задаём ratio: если каталога не хватит до limit,
            // blendStationTracks сам доберёт остаток своими (не обрезаем выдачу ниже limit).
            // Жёсткий потолок доли своих для мягких активностей и era, но без потери итогового limit.
            const ownTarget = (eraStation || otherActivity) ? Math.min(ownPicked.length, Math.max(1, Math.round(limit * ratio))) : ownPicked.length
            const ownPart = ownPicked.slice(0, ownTarget)
            if (ownPart.length) out = blendStationTracks(ownPart, out, limit, ratio)
            // Если суммарно после дедупликации меньше limit — добираем каталогом станции до limit.
            if (out.length < limit && catalogReserve.length) {
              const seenIds = new Set(out.filter((t) => t.id != null && t.id !== '').map((t) => String(t.id)))
              const seenKeys = new Set(out.map((t) => waveKeyOf(t.artist, t.title)))
              const extra = dropExcluded(filterDisliked(filterAiMarked(catalogReserve, noAi), excluded))
              for (const t of extra) {
                if (out.length >= limit) break
                const k = waveKeyOf(t.artist, t.title)
                if ((t.id != null && t.id !== '' && seenIds.has(String(t.id))) || seenKeys.has(k)) continue
                if (t.id != null && t.id !== '') seenIds.add(String(t.id))
                seenKeys.add(k)
                out.push(t)
              }
            }
          } catch { /* пул Яндекса недоступен — станция продолжает каталогом */ }
        }
        return spreadStationArtists(out.slice(0, limit))
      }
      const mMatch = /^mood:(\d+)$/.exec(id)
      if (mMatch) {
        const catMoods = catalogMoodStations()
        const idx = Number(mMatch[1]) - 1
        const center = catalogMoodCache.centers && catalogMoodCache.centers[idx]
        if (!center) return json(res, 404, { error: 'unknown station', id })
        const cat = await stationRank(events, want, { seedVec: Float32Array.from(center) })
        const items = dropExcluded(filterDisliked((cat && cat.results) || []), excluded)
        const meta = catMoods.find((x) => x.id === id) || { id }
        return json(res, 200, { results: finishStation(await mixOwn(await select(meta, items), meta, false)), station: meta })
      }
      const lMatch = /^lang:([a-z]{2})$/.exec(id)
      if (lMatch) {
        const st = await localStations()
        const meta = st.list.find((x) => x.id === id)
        if (!meta) return json(res, 404, { error: 'unknown station', id })
        // Внутри языка ранжирует общий профиль: «русское» — это про язык,
        // а не про отдельный вкус к русскому.
        const cat = await stationRank(events, want, { langs: meta.langs })
        const items = dropExcluded(filterDisliked((cat && cat.results) || []), excluded)
        return json(res, 200, { results: finishStation(await mixOwn(await select(meta, items), meta, false)), station: meta })
      }
      const eMatch = /^era:(\d{4})$/.exec(id)
      if (eMatch || id === 'activity:Ностальгия') {
        const st = await localStations()
        const meta = st.list.find((x) => x.id === id)
        if (!meta) return json(res, 404, { error: 'unknown station', id })
        // Внутри десятилетия ранжирует общий профиль: «90-е» — это про год
        // выпуска, а не про отдельный вкус к 90-м.
        const cat = await stationRank(events, want, { yearFrom: meta.yearFrom, yearTo: meta.yearTo })
        const items = dropExcluded(filterDisliked((cat && cat.results) || []), excluded)
        return json(res, 200, { results: finishStation(await mixOwn(await select(meta, items), meta, false)), station: meta })
      }
      const gMatch = /^genre:(.+)$/.exec(id)
      const aMatch = /^activity:(.+)$/.exec(id)
      if (gMatch || aMatch) {
        const st = await localStations()
        const meta = st.list.find((x) => x.id === id)
        const genres = gMatch ? [gMatch[1]] : ((meta && meta.genres) || [])
        if (!meta || !genres.length) return json(res, 404, { error: 'unknown station', id })
        // Вкус станции в три ступени, от самого точного к общему:
        //   1. что человек слушал ИМЕННО на этой станции;
        //   2. что он вообще слушает в этих жанрах;
        //   3. общий профиль (он всегда приходит в catalogWave как prior).
        // Раньше была только вторая ступень, поэтому «Для тренировки» звучала
        // одинаково всегда: станция не помнила ни одного своего прослушивания.
        const stationEvents = events.filter((e) => e && e.station === id)
        const genreEvents = eventsForGenres(getCatalog(), events, genres)
        const tasteEvents = stationEvents.length ? stationEvents : genreEvents
        // Ось энергии: станция отбирает по звуку, а не по названию жанра.
        // Причина — замер по этой библиотеке: спокойных жанров 47 треков из
        // 4731, поэтому «Для сна» физически не могла набрать спокойного и
        // уходила в общий профиль — в хип-хоп и глитч. По оси спокойного
        // около 150 треков, и это лоу-фай с эмбиентом.
        //
        // Ось спокойствия громким станциям не подходит — это проверено живьём:
        // «Тяжёлое» с ней выдавало Gorillaz и Jona Lewie «Stop the Cavalry»,
        // громко по темпу, но не тяжело. Поэтому у громких станций не тот же
        // вектор со знаком минус, а своя ось тяжести: у неё другой центроид.
        // Направление станции в пространстве эмбеддингов. Это не фильтр
        // жанров, а «как должно звучать»:
        //   calm  — тихо и без надрыва (центроид спокойных жанров);
        //   loud  — наоборот, самый энергичный край той же оси;
        //   heavy — жёстко по звуку (центроид метала, хард-рока и хардкора);
        //   party — энергично, но не жёстко: loud минус составляющая heavy.
        // Замер по каталогу: calm даёт лоу-фай, heavy — габбер и uptempo,
        // party — EDM и танцевальную поп-музыку. Пересечение heavy и party
        // 0 из 60 треков; с «Для тренировки» — 7 из 60.
        const axisKind = (meta && meta.axis) || null
        let axisVec = null
        if (axisKind) {
          try {
            const mx = matrixFor(getCatalog())
            if (axisKind === 'calm') axisVec = calmAxis(mx)
            else if (axisKind === 'loud') axisVec = negateAxis(calmAxis(mx))
            else if (axisKind === 'heavy') axisVec = heavyAxis(mx)
            else if (axisKind === 'party') axisVec = orthogonalAxis(negateAxis(calmAxis(mx)), heavyAxis(mx), { strength: 3 })
          } catch { axisVec = null }
        }
        // Для сна проверяем весь узкий пул до ограничения размера порции.
        const sleep = id === 'activity:Для сна'
        const poolSize = sleep ? Math.max(want, catalogGenrePool(getCatalog(), genres)) : want
        const genreFilter = genres
        // skip: станция берёт не самый край оси, а следующий пояс. Без этого
        // «Для сна» и «Спокойное» отдавали один и тот же список.
        let skipIds = null
        const skipN = Number(meta && meta.skip) || 0
        if (axisVec && skipN > 0) {
          try {
            const mx = matrixFor(getCatalog())
            const edge = axisKind === 'calm'
              ? rankedByEnergy(mx, calmAxis(mx), { direction: 'calm', limit: skipN })
              : rankedByAxis(mx, axisVec, { limit: skipN })
            skipIds = new Set(edge.map((x) => mx.ids[x.i]))
          } catch { skipIds = null }
        }
        // Память станции на осевых станциях. Ось отвечает на «как звучит»,
        // но что человек слушает ИМЕННО здесь — тоже сигнал, и раньше он терялся:
        // seedVec заменял профиль целиком, поэтому трёхуровневая память из
        // cb4d0d6 работала только у станций без оси. Вес памяти ограничен
        // (blendAxis), чтобы пара прослушиваний не развернула направление.
        let seedVec = axisVec
        if (axisVec) {
          try {
            const mx = matrixFor(getCatalog())
            // Как и в /wave: после нового онбординга старая история не должна
            // перетягивать вкус обратно на прежние вкусы.
            const onb = readProfile(path.join(DATA_DIR, 'taste-onboarding.json'))
            const afterOnb = (list) => onb?.ts ? list.filter(ev => Number(ev.ts) >= onb.ts * 1000) : list
            // Ось отвечает за настроение станции, но не заменяет вкус целиком:
            // общий профиль подмешивается с ограниченным весом (до 25%), затем
            // поверх него — память именно этой станции (до 40%).
            const global = buildProfile(getCatalog(), eventsWithDislikes(afterOnb(history)), { libVectors: loadLibVectors(), seedVectors: seedVecs })
            if (global && global.vec) {
              const centeredGlobal = centerVector(mx, global.vec) || global.vec
              seedVec = blendAxis(axisVec, centeredGlobal, { evidence: global.evidence, maxShare: 0.25 }) || axisVec
            }
            const freshStationEvents = afterOnb(stationEvents)
            if (freshStationEvents.length) {
              const built = buildProfile(getCatalog(), eventsWithDislikes(freshStationEvents), { libVectors: loadLibVectors(), seedVectors: seedVecs })
              if (built && built.vec) {
                const centered = centerVector(mx, built.vec) || built.vec
                // Вес памяти — взвешенные события, а не число строк: 5 скипов
                // не должны значить столько же, сколько 5 дослушиваний.
                seedVec = blendAxis(seedVec, centered, { evidence: built.evidence }) || seedVec
              }
            }
          } catch { seedVec = axisVec }
        }
        const tempoTarget = Number(meta && meta.tempo) || 0
        const cat = await stationRank(events, poolSize, {
          genres: genreFilter, tempoTarget, coreGenres: meta.core || null,
          ...(axisVec ? { seedVec, seedCentered: true, extraExclude: skipIds } : { tasteEvents }),
        })
        let items = dropExcluded(filterDisliked((cat && cat.results) || []), excluded)
        catalogReserve = Array.isArray(cat && cat.results) ? cat.results : []
        if (sleep) {
          const query = getCatalog().prepare('SELECT genre, album FROM tracks WHERE lower(title)=lower(?) AND lower(artist)=lower(?)')
          const {sleepCandidate}=await import('./stations-spec.mjs')
          const online = dropExcluded(filterDisliked(await searchSleep(excluded)), excluded)
          const tempo = tempoMap()
          const bpm = t => tempo.get(trackKey(t.artist,t.title)) || tempo.get(Number(String(t.id).replace(/^cat:/,'')))
          // Лимит артиста при ранжировании мог скрыть его спокойные записи.
          const reserve = sleepPool(matrixFor(getCatalog()).meta, bpm).map(catalogItem)
          items = items.concat(dropExcluded(filterDisliked(reserve), excluded), online)
          const seen = new Set()
          items = items.filter(t => {
            const key = waveKeyOf(t.artist, t.title)
            if (seen.has(key)) return false
            const rows = query.all(t.title, t.artist)
            const tags = rows.map(row => row.genre)
            if (t.source === 'itunes') tags.push(t.genre)
            if (!sleepCandidate({ ...t, bpm: bpm(t) || t.bpm }, tags) || !rows.every(row => sleepCandidate({ ...t, ...row }, tags))) return false
            seen.add(key)
            return true
          })
        }
        items = sleep ? order(items) : await select(meta, items)
        items = await mixOwn(items, meta, sleep)
        // Если после выбора и подмешивания своих порция меньше limit — добираем локальным каталогом
        // по жанрам станции (без сети iTunes, с реальной длительностью из catalog.db).
        if (!sleep && items.length < limit && Array.isArray(genres) && genres.length) {
          try {
            const haveKeys = new Set(items.map((t) => waveKeyOf(t.artist, t.title)))
            const haveIds = new Set(items.filter((t) => t.id).map((t) => String(t.id)))
            const lowered = genres.map((g) => String(g).toLowerCase())
            const ph = lowered.map(() => '?').join(',')
            const rows = getCatalog().prepare(`SELECT * FROM tracks WHERE lower(genre) IN (${ph}) ORDER BY RANDOM() LIMIT 400`).all(...lowered)
            const clean = dropExcluded(filterDisliked(filterAiMarked(rows.map((r) => catalogItem(r)), wantsNoAi(url)), excluded))
            for (const t of clean) {
              if (items.length >= limit) break
              const k = waveKeyOf(t.artist, t.title)
              if (haveKeys.has(k) || (t.id && haveIds.has(String(t.id))) || slowedTitle(t.title)) continue
              haveKeys.add(k); if (t.id) haveIds.add(String(t.id))
              items.push(t)
            }
            items = spreadStationArtists(items.slice(0, limit))
          } catch { /* если локального добора нет — возвращаем что есть */ }
        }
        // own — сколько станция помнит своих прослушиваний. Без этого числа
        // не видно, работает память или станция живёт на общем вкусе.
        return json(res, 200, {
          results: finishStation(items),
          station: { ...(meta || { id, genres }), own: stationEvents.length,
            taste: stationEvents.length ? 'station' : (axisVec ? 'energy' : (genreEvents.length ? 'genre' : 'global')),
            axis: axisVec ? axisKind : null, tempo: tempoTarget || null },
        })
      }
      const m = /^local:(\d+)$/.exec(id)
      if (!m) return json(res, 404, { error: 'unknown station', id })
      const st = await localStations()
      const cluster = st.clusters[Number(m[1]) - 1]
      if (!cluster) return json(res, 404, { error: 'unknown station', id })
      let map = null
      try { map = await navidromeSongMap() } catch { map = null }
      const items = dropExcluded(filterDisliked(cluster.members.map((r) => localItem(r, map))), excluded)
      // перемешиваем: станция не должна быть одинаковой от запуска к запуску
      for (let i = items.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1))
        const t = items[i]
        items[i] = items[j]
        items[j] = t
      }
      items.splice(0, items.length, ...order(items))
      // Имя берём у самого кластера: в list его может не быть, если настроения
      // пришли из каталога — тогда st.list[N-1] это чужой элемент.
      const ci = Number(m[1]) - 1
      const meta = { id, name: (st.clusters[ci] && st.clusters[ci].name) || 'Разное', kind: 'mood' }
      return json(res, 200, { results: finishStation(items), station: meta })
    } catch (e) {
      return json(res, 500, { error: e.message })
    }
  }

  if (url.pathname === '/open') {
    const target = url.searchParams.get('url') || ''
    if (!/^https?:\/\//.test(target)) return json(res, 400, { error: 'bad url' })
    try {
      const { spawn } = await import('node:child_process')
      spawn('cmd', ['/c', 'start', '', target], { detached: true, stdio: 'ignore' }).unref()
      return json(res, 200, { ok: true })
    } catch (e) {
      return json(res, 500, { error: e.message })
    }
  }

const audsetLyricsCache = (globalThis.__audsetLyricsCache ||= new Map())
  if (url.pathname === '/lyrics-audset') {
    const opts = {
      artist: (url.searchParams.get('artist') || '').slice(0, 200),
      title: (url.searchParams.get('title') || '').slice(0, 250),
      base: (url.searchParams.get('base') || '').slice(0, 250),
      duration: Number(url.searchParams.get('duration')) || 0,
      strictTitle: url.searchParams.get('strict') === '1',
    }
    const key = JSON.stringify(opts)
    const hit = audsetLyricsCache.get(key)
    if (hit && Date.now() - hit.t < 30 * 60 * 1000) return json(res, 200, hit.v)
    const out = await fetchAudsetLyrics(opts)
    if (audsetLyricsCache.size >= 200) audsetLyricsCache.delete(audsetLyricsCache.keys().next().value)
    audsetLyricsCache.set(key, { t: Date.now(), v: out })
    return json(res, 200, out)
  }

  if (url.pathname === '/stream-url') {
    const id = url.searchParams.get('id') || ''
    try {
      // cat:ym:NNN — это трек Яндекса, у него реальный поток напрямую.
      const catYm = id.match(/^cat:ym:(\d+)/)
      if (catYm) return json(res, 200, await ymStreamUrl(catYm[1]))
      if (id.startsWith('cat:')) {
        const db = getCatalog()
        const rowMatch = id.match(/^cat:(\d+)$/)
        let row = null
        if (db && rowMatch) {
          try { row = db.prepare('SELECT * FROM tracks WHERE id = ?').get(Number(rowMatch[1])) || null } catch { row = null }
        }
        const exactRecording = url.searchParams.get('exactRecording') === '1'
        if (exactRecording && row && !(row.duration > 0)) {
          const sourceId = /^(it:)?(\d+)$/.exec(row.deezer_id)
          if (sourceId) {
            try {
              const [, itunes, id] = sourceId
              const response = await fetch(itunes ? `https://itunes.apple.com/lookup?id=${id}&country=US` : `https://api.deezer.com/track/${id}`, { signal: AbortSignal.timeout(2500) })
              const data = response.ok ? await response.json() : null
              const match = itunes ? (Array.isArray(data?.results) ? data.results.find(t => String(t?.trackId) === id) : null) : data
              const artist = itunes ? match?.artistName : match?.artist?.name
              const title = itunes ? match?.trackName : match?.title
              const duration = itunes ? Number(match?.trackTimeMillis) / 1000 : Number(match?.duration)
              if (String(itunes ? match?.trackId : match?.id) === id && artist && title &&
                  normalizeKey(artist, title) === normalizeKey(row.artist, row.title) && Number.isFinite(duration) && duration > 30) {
                const changed = db.prepare('UPDATE tracks SET duration = ? WHERE id = ? AND deezer_id = ? AND duration IS NULL').run(duration, row.id, row.deezer_id)
                if (changed.changes) forgetMatrix(db)
                row.duration = duration
              }
            } catch { /* Метаданные недоступны — запись остаётся неподтверждённой. */ }
          }
        }
        if (exactRecording && !(Number(row?.duration) > 0)) {
          return json(res, 200, { error: 'Запись не подтверждена', code: 'CAT_NO_SOURCE', unavailable: true })
        }
        if (!row && db && url.searchParams.get('artist') && url.searchParams.get('title')) {
          row = findByKey(db, url.searchParams.get('artist'), url.searchParams.get('title')) || null
        }
        // Не ищем cat:NNN как YM-ID (даёт YM_HTTP_400): подбираем точный трек Яндекса,
        // а если его нет (например, запись есть только в iTunes/Deezer) — отдаём рабочее превью через /audio.
        const artist = String(row?.artist || url.searchParams.get('artist') || '').trim()
        const title = String(row?.title || url.searchParams.get('title') || '').trim()
        let ymMiss
        if (artist && title) {
          let timer
          const exact = await Promise.race([
            (async () => {
              try {
                const query = (artist + ' ' + title).trim()
                const rows = await ymSearch(query, 10, { requireSuccess: true })
                const m = ymAudioMatch(rows, artist, title, Number(row?.duration))
                if (!m) return { ymMiss: query }
                const tid = m && String(m.id || '').match(/ym:(\d+)/)?.[1]
                if (!tid) return null
                const s = await ymStreamUrl(tid)
                return s?.url ? { ...s, source: 'yandex', preview: false, ymId: tid } : null
              } catch { return null }
            })(),
            new Promise(resolve => { timer = setTimeout(() => resolve(null), 6000); timer.unref?.() }),
          ]).finally(() => clearTimeout(timer))
          if (exact?.url) return json(res, 200, exact)
          ymMiss = exact?.ymMiss
        }
        if (row?.preview_url) {
          const reqHost = String(req.headers.host || '')
          const host = /^127\.0\.0\.1:\d+$/.test(reqHost) ? reqHost : '127.0.0.1:' + PORT
          return json(res, 200, { url: 'http://' + host + '/audio?u=' + encodeURIComponent(String(row.preview_url)), preview: true, source: 'preview', ymMiss })
        }
        return json(res, 200, { error: 'для трека каталога нет доступного источника', code: 'CAT_NO_SOURCE', unavailable: true, ymMiss })
      }
      return json(res, 200, await ymStreamUrl(id))
    } catch (e) {
      // Структурный отказ — тоже ответ: иначе hubCall повторяет 500 трижды, а плеер ждёт.
      // unavailable:true («no-rights», снятая запись) НЕ означает, что токен мёртв.
      return json(res, 200, { error: e?.message || String(e), code: e?.code || 'YM_STREAM_ERROR', unavailable: e?.kind === 'unavailable' })
    }
  }

  if (url.pathname === '/wave/feedback' && req.method === 'POST') {
    let raw = ''
    let over = false
    req.on('data', (c) => {
      if (over) return
      raw += c
      if (raw.length > 64 * 1024) { over = true; raw = ''; json(res, 413, { error: 'слишком большое тело' }) }
    })
    req.on('end', async () => {
      if (over) return
      try {
        const body = JSON.parse(raw || '{}')
        // отзывов в Яндекс больше нет: волна считается локально, шлём пустой успех
        json(res, 200, { ok: true, local: true, type: body.type || 'trackFinished' })
      } catch (e) {
        json(res, 500, { error: e.message })
      }
    })
    return
  }

  if (url.pathname === '/suggest') {
    const q = (url.searchParams.get('q') || '').trim()
    if (!q) return json(res, 200, { results: [] })
    // Тот же флаг, что у /search и /search-yt. Без него в режиме «скрывать ИИ»
    // подсказки возвращали помеченные треки, и обход фильтра шёл через них же:
    // фронт склеивает подсказки с выдачей поиска.
    const noAi = wantsNoAi(url)
    const hit = cacheGet('sg:' + q + (noAi ? '|noai' : ''))
    if (hit) return json(res, 200, { results: hit, cached: true })
    const partial = url.searchParams.get('refresh') === '1' ? null : cacheGetPrefix('sg:', q, noAi)
    if (partial) return json(res, 200, { results: partial, cached: true, partial: true })
    try {
      const items = await catalogSearch(q, { variants: 1, limits: { itunes: 12, deezer: 10, ym: 8 }, max: 14 })
      const clean = filterAiMarked(items, noAi)
      cacheSet('sg:' + q + (noAi ? '|noai' : ''), clean)
      return json(res, 200, { results: clean })
    } catch (e) {
      return json(res, 500, { error: e.message })
    }
  }

  if (url.pathname === '/search-sc') {
    const q = (url.searchParams.get('q') || '').trim().slice(0, 300)
    if (!q) return json(res, 200, { results: [] })
    const noAi = wantsNoAi(url)
    const key = 'sc:' + q + (noAi ? '|noai' : '')
    const hit = cacheGet(key)
    if (hit) return json(res, 200, { results: hit })
    if (scHealth.paused()) return json(res, 200, { results: [], unavailable: true })
    return searchScImport(scSearch, q).then(items => {
      const results = filterAiMarked(items, noAi)
      scHealth.report('ok')
      cacheSet(key, results)
      return json(res, 200, { results })
    }).catch(error => {
      scHealth.report(error.killed ? 'timeout' : 'failed')
      return json(res, 200, { results: [], unavailable: true })
    })
  }

  if (url.pathname === '/search-yt') {
    const q = url.searchParams.get('q') || ''
    if (!q.trim()) return json(res, 200, { results: [] })
    // Тот же флаг, что у /search: фронт склеивает каталог и youtube в одну выдачу,
    // поэтому фильтр должен работать в обоих источниках, иначе помеченный трек
    // возвращается через youtube.
    const noAi = wantsNoAi(url)
    const youtubeOnly = url.searchParams.get('youtubeOnly') === '1'
    const cacheKey = (youtubeOnly ? 'yt-only:' : 'yt:') + q + (noAi ? '|noai' : '')
    const hit = cacheGet(cacheKey)
    if (hit) return json(res, 200, { results: hit })
    ytSearch(q, 8).catch(() => []).then(async (yt) => youtubeOnly ? yt : yt.concat(await scSearch(q, 5, 12000).catch(() => [])))
      .then((items) => {
        const clean = filterAiMarked(items, noAi)
        cacheSet(cacheKey, clean)
        json(res, 200, { results: clean })
      })
      .catch((e) => json(res, 500, { error: e.message }))
    return
  }

  if (url.pathname === '/jobs') {
    pruneJobs()
    return json(res, 200, { jobs: [...jobs.entries()].map(([id, j]) => ({ id, ...j })) })
  }

  if (url.pathname === '/download' && req.method === 'POST') {
    let raw = ''
    let over = false
    req.on('data', (c) => {
      if (over) return
      raw += c
      if (raw.length > 64 * 1024) { over = true; raw = ''; json(res, 413, { error: 'слишком большое тело' }) }
    })
    req.on('end', async () => {
      if (over) return
      try {
        const body = JSON.parse(raw || '{}')
        let dlBody = body
        // cat:NNN — внутренний id строки каталога, а НЕ Deezer ID. Раньше он уходил в
        // deezerTrack(NNN) и качался чужой трек (либо падал), даже если строка из iTunes.
        const catRowMatch = String(body?.id || '').match(/^cat:(\d+)$/)
        if (catRowMatch && !body?.ymId) {
          try {
            const row = getCatalog()?.prepare('SELECT * FROM tracks WHERE id = ?').get(Number(catRowMatch[1]))
            if (row) {
              if (/^\d+$/.test(String(row.deezer_id || ''))) dlBody = { ...body, id: 'dz:' + row.deezer_id }
              else dlBody = { ...body, id: 'cat-src:' + row.id, url: undefined }
            }
          } catch { /* строка не найдена — оставляем обычный разбор */ }
        }
        const reqInfo = await resolveDownloadRequest(dlBody, { deezerTrack })
        const meta = reqInfo.meta
        if (!meta?.title) return json(res, 400, { error: 'нет title' })
        pruneJobs()
        const id = 'job' + ++seq
        jobs.set(id, { status: 'running', progress: 0, log: 'в очереди', title: meta.artist + ' — ' + meta.title })
        json(res, 200, { jobId: id })
        try {
          const onLog = (m) => { const j = jobs.get(id); if (j) j.log = m }
          const onPct = (pct) => { const j = jobs.get(id); if (j) j.progress = pct }
          if (reqInfo.kind === 'ym') await downloadYmWithFallback(meta, { ymDownload, ytDownload: downloadTrack, onLog }, onPct)
          else await downloadTrack(meta, onLog, onPct)
          const cur = jobs.get(id)
          if (cur) cur.log = 'обновляю библиотеку…'
          const scanned = await scanLibrary()
          if (scanned) {
            // Скан обновил библиотеку, но кэш карты Navidrome живёт 10 минут.
            // Сбрасываем его, находим скачанный трек и сразу считаем вектор:
            // иначе скачанное не попадает в профиль вкуса и локальные слоты
            // волны до первого прослушивания или фонового тика раз в минуту.
            try {
              ndCache.at = 0
              ndCache.pending = null
              ndCache.map = null
              const map = await navidromeSongMap(4000)
              let songId = navSongIdOf(meta.artist, meta.title, map)
              if (!songId) {
                const wantA = normStr(String(meta.artist || '').split(',')[0] || '')
                const wantT = normStr(meta.title || '')
                const hit = (ndCache.songs || []).find((s) => normStr(s.title) === wantT && normStr(String(s.artist || '').split(',')[0]) === wantA)
                songId = hit ? normalizeSongId(hit.id) : ''
              }
              if (songId) await warmLibraryVector(songId, meta.artist, meta.title)
            } catch (e) { console.error('download vector warm:', String((e && e.message) || e)) }
          }
          // Скачивание — явный выбор вкуса, даже если прослушивания ещё не было.
          recordDownload(meta.artist, meta.title)
          const j = jobs.get(id)
          if (j) { j.status = 'done'; j.log = scanned ? 'готово' : 'готово (библиотека обновится позже)' }
        } catch (e) {
          const j = jobs.get(id)
          if (j) { j.status = 'error'; j.log = String(e.message).slice(0, 300) }
        }
      } catch (e) {
        json(res, 500, { error: e.message })
      }
    })
    return
  }

  json(res, 404, { error: 'not found' })
}

server.on('error', (e) => {
  // Порт занят — не умираем молча: приложение показывает эту строку человеку.
  // Уходить на соседний порт нельзя: его ждут Rust (lib.rs) и фронт, и они
  // будут искать хаб на 4540, пока он живёт на 4541.
  if (e && e.code === 'EADDRINUSE') {
    console.error(`hub: порт ${PORT} занят другой программой — закрой её и запусти Mango снова`)
    process.exit(2)
  }
  console.error('hub: ' + (e && e.message ? e.message : String(e)))
  process.exit(1)
})

// Папка с музыкой должна существовать до мастера первого запуска: иначе
// /config честно отвечает «не хватает папки», и человеку предлагают что-то
// выбирать, хотя по умолчанию всё уже устроено.
try {
  fs.mkdirSync(cfg().paths.library, { recursive: true })
} catch (e) {
  console.error('hub: папку с музыкой создать не удалось: ' + ((e && e.message) || e))
}

// Старая сид-база Navidrome не содержала строки library — сканер отвечал
// «no libraries available for scanning», и библиотека оставалась пустой.
// Восстанавливаем запись до того, как Navidrome уйдёт в первый скан; если
// база уже успела поработать без строки, запускаем скан после починки.
if (!testListen) {
  try {
    const repair = ensureNavidromeLibrary({
      dbPath: path.join(DATA_DIR, 'navidrome.db'),
      libraryPath: cfg().paths.library,
    })
    if (repair.changed) {
      console.log('[library] запись библиотеки в базе Navidrome восстановлена — запускаю скан')
      let tries = 0
      const kick = () => {
        scanLibrary().then((ok) => {
          if (ok) { console.log('[library] скан после восстановления завершён'); return }
          if (++tries < 5) setTimeout(kick, 2500).unref()
        }).catch(() => { if (++tries < 5) setTimeout(kick, 2500).unref() })
      }
      setTimeout(kick, 1200).unref()
    } else if (!repair.ok && repair.reason !== 'база Navidrome ещё не создана') {
      console.error('[library] ' + repair.reason)
    }
  } catch (e) {
    console.error('[library] восстановление: ' + String((e && e.message) || e))
  }
}

// --- версия формата данных ---
// До старта сервера: миграция может занять секунды на большом каталоге, и
// отвечать запросами в это время нельзя. Профиль новее приложения —
// единственный случай, когда хаб обязан отказаться работать, а не «попробовать».
try {
  const mig = migrate({
    dataDir: DATA_DIR,
    openDb: () => (catalogDb = openCatalog(CATALOG_FILE)),
    log: (m) => { if (!testListen) console.log('[schema]', m) },
  })
  schemaVersionNow = mig.to
  if (!testListen && mig.applied.length) console.log('[schema] профиль', mig.from, '→', mig.to, 'миграций', mig.applied.length)
} catch (e) {
  if (e instanceof SchemaTooNewError) {
    schemaBlock = e.message
    catalogDb = null
  } else {
    // Не смогли довести профиль — тем более не открываем его на запись.
    schemaBlock = 'миграция данных не удалась: ' + String((e && e.message) || e).slice(0, 200)
  }
  schemaVersionNow = readSchemaVersion({ dataDir: DATA_DIR })
  console.error('[schema]', schemaBlock)
}
if (testListen) {
  await testListen(server)
} else {
server.listen(PORT, '127.0.0.1', () => console.log('hub on ' + PORT))

// Поднимаем оба экстрактора сразу: иначе первый трек после запуска приложения
// платит ещё и за импорт yt_dlp внутри нового python-процесса (~2-3 с).

setTimeout(() => { pruneJobs(); pruneAudioCache() }, 5000).unref()
setInterval(pruneJobs, 5 * 60 * 1000).unref()
setInterval(pruneAudioCache, 60 * 60 * 1000).unref()

// --- фоновые таймеры первого запуска ---
// ВАЖНО: они на верхнем уровне модуля, а не внутри handle(). Внутри роутов
// таймер регистрировался только на запросах, дошедших до конца цепочки (то есть
// на 404), и на чистой установке автозасев не срабатывал никогда.
// Автодокачка комплекта: если ни в системе, ни у нас нет ffmpeg/Python —
// качаем сами. В фоне и позже старта, чтобы не спорить с первым запросом.
// Если в системе всё есть (downloadPlan пуст) — не качаем ничего.
setTimeout(function autoRuntimeTick() {
  try {
    const S = runtimeState()
    const plan = downloadPlan().plan
    if (!plan.length || S.running) return
    console.log('[runtime] нечего взять в системе — качаю', plan.join(', '))
    Object.assign(S, { running: true, done: false, error: '', startedAt: Date.now(), log: ['качаю: ' + plan.join(', ')] })
    ensureRuntime({ log: (m) => { S.log.push(String(m).slice(0, 200)); if (S.log.length > 20) S.log.shift() } })
      .then(() => {
        S.done = true
        try { Object.assign(C, cfg({ reload: true })) } catch { /* конфиг не критичен */ }
      })
      .catch((e) => { S.error = String((e && e.message) || e).slice(0, 300) })
      .finally(() => { S.running = false })
  } catch { /* докачка не должна ронять хаб */ }
}, 20 * 1000).unref()

// Автозасев: каталог почти пуст — значит человек здесь впервые. Ждём минуту,
// чтобы старт приложения не спорил с засевом за процессор и сеть.
setTimeout(function autoSeedTick() {
  autoSeedPending = false
  try {
    const db = getCatalog()
    if (db && needsSeed(countTracks(db)) && !publicSeed().running && !publicSeed().done) {
      const queries = readSeedQueries({ limit: 500 })
      if (queries.length) {
        console.log('[seed] каталог почти пуст — засеиваю', queries.length, 'жанров')
        runFirstRunSeed({
          db,
          queries,
          // Тот же срез первого прохода, что и у ручного засева.
          firstPass: Math.max(SEED_USABLE, Number(hardwareReport().recommendation?.firstPassTracks) || SEED_FIRST),
          sections: readSeedSections({}),
          preferred: seedPreferredGenres(),
          seed: (d, o) => searchSeeds(d, o),
          // Снимаем паузу: засев — фоновая работа, и ждать, пока человек перестанет
          // слушать, нельзя (на паузе он висел бы бесконечно).
          embed: async (d, o) => {
            try { await fetch(EMBED_URL + '/resume', { method: 'POST', signal: AbortSignal.timeout(4000) }) } catch { /* эмбеддер не поднят */ }
            return embedMissing(d, { ...o, serviceUrl: EMBED_URL })
          },
          log: (m) => console.log('[seed]', m),
        }).catch((e) => console.error('[seed]', e && e.message))
      }
    }
  } catch (e) {
    console.error('[seed] не удалось запустить автозасев:', e?.message || e)
  }
}, 60 * 1000).unref()

// Сохраняем расписание в каталоге, чтобы перезапуск не сбрасывал паузу.
const minute = 60000
async function autoCatalogTick() {
  try {
    await handle(catalogTickRequest, new http.ServerResponse(catalogTickRequest))
  } catch (e) { console.warn('[catalog] auto update:', e.code || e.name, e.stack?.split('\n')[1]?.slice(-100)) }
  finally { setTimeout(autoCatalogTick, minute).unref() }
}
setTimeout(autoCatalogTick, 75 * 1000).unref()
}

async function runCatalogJobs(GROW, TREND, growFromTaste, refreshTrending, minute) {
    if (GROW.running || TREND.running || Date.now() - (globalThis.__playbackAt || 0) < minute) return
    const db = getCatalog()
    if (!db) return
    db.exec('CREATE TABLE IF NOT EXISTS catalog_schedule (job TEXT PRIMARY KEY, due INTEGER, success INTEGER, cursor INTEGER, outcome TEXT)')
    const read = db.prepare('SELECT * FROM catalog_schedule WHERE job=?')
    const jobs = [['grow', GROW, growFromTaste], ['trend', TREND, refreshTrending]]
      .map(([name, state, run]) => ({ name, state, run, saved: read.get(name) || {} }))
      .sort((a,b) => (a.saved.due || 0) - (b.saved.due || 0))
    for (const { name, state, run, saved } of jobs) {
      state.nextAt = saved.due || 0
      state.lastSuccess = saved.success || 0
      state.outcome = saved.outcome || 'pending'
      if (state.nextAt > Date.now()) continue
      const grow = name === 'grow'
      if (grow && countWithVectors(db) >= growthTarget) { state.outcome = 'target'; continue }
      state.cursor = saved.cursor || 0
      state.auto += 1
      let ok = false
      try {
        await run(db)
        ok = grow ? state.ready > 0 : state.tracks > 0 && state.failed < state.tracks
        state.outcome = grow && state.interrupted ? 'paused' : grow && state.offline ? 'offline' : ok ? 'updated' : state.failed ? 'failed' : 'empty'
      } catch (e) {
        state.outcome = 'failed'
        state.last = String(e.message || e).slice(0,120)
      }
      if (ok) state.lastSuccess = Date.now()
      const delay = ['paused', 'offline'].includes(state.outcome) ? 5 : !ok ? 30 : grow ? 240 : 360
      state.nextAt = Date.now() + delay * minute
      db.prepare('INSERT OR REPLACE INTO catalog_schedule(job,due,success,cursor,outcome) VALUES(?,?,?,?,?)')
        .run(name, state.nextAt, state.lastSuccess, state.cursor, state.outcome)
      return false
    }
    return true
}
