/**
 * Аудит библиотеки: содержимое файла против того, что обещает имя.
 *
 * Зачем. 2026-12-10 владелец услышал: в плеере «panamera x hoodtrap», в колонках
 * другая музыка. Оказалось, импорт клал в библиотеку чужие треки — 10 из 48.
 * Причина была в поиске (см. hub.mjs: суффикс « audio» ломал выдачу YouTube),
 * но проверить уже собранную библиотеку этим скриптом всё равно нужно: старые
 * подмены никуда не делись сами.
 *
 * Два режима:
 *   node tools/library-audit.mjs              — сверка длительностей с Яндексом.
 *                                               Дешёво: только метаданные, без
 *                                               скачивания. Даёт подозрения.
 *   node tools/library-audit.mjs --audio ...  — скачать эталон и сравнить звук
 *                                               по хромаграмме. Дорого, но
 *                                               отвечает точно.
 *
 * Порог длительности намеренно грубый: slowed-версия законно длиннее
 * оригинала. Поэтому расхождение — это ПОДОЗРЕНИЕ, а не приговор. Приговор
 * выносит --audio: там сравнение гармонии, а не секунд.
 *
 * Замер точности (2026-12-10, контроль на заведомо верном треке): тот же трек
 * даёт sim 0.90-0.98, другая запись — 0.03-0.09. Порог 0.70 взят посередине.
 */
import fs from 'node:fs'
import path from 'node:path'
import { execFile, execFileSync } from 'node:child_process'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'
import { cfg } from './config.mjs'

const run = promisify(execFile)
const C = cfg()
// Корень проекта — на уровень выше tools/. Через fileURLToPath: ручная чистка
// «/C:/...» в .pathname на Windows даёт путь без корня, и токен не находится.
const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const LIB = path.join(C.paths.library, 'Import')
const FFPROBE = (C.paths.ffmpeg || 'ffprobe').replace(/ffmpeg(\.exe)?$/i, 'ffprobe$1')
const VENV = path.join(ROOT, 'embedder', '.venv', 'Scripts', 'python.exe')
const WORK = path.join(ROOT, '_tmp', 'library-audit')

/** Расхождение длительности, после которого стоит смотреть внимательно. */
export const DUR_SUSPECT_SEC = 3
/** Ниже этого совпадения хромаграмм — это другая запись. */
export const AUDIO_MATCH_MIN = 0.70

const YM_API = 'https://api.music.yandex.net'

function ymToken() {
  try {
    const f = path.join(ROOT, 'tools', '.ym-token.json')
    return JSON.parse(fs.readFileSync(f, 'utf8')).token || ''
  } catch { return '' }
}

/**
 * Какая версия трека названа в строке: slowed, sped up, nightcore, оригинал.
 *
 * Зачем. Звук может совпасть, а название врать: файл назван «Super Slowed»,
 * внутри обычный slowed; назван slowed, внутри оригинал. Для человека это
 * важно — он искал замедленную версию, а получил другую.
 *
 * Замер 2026-12-10: DJ TÖRKE назван slowed, внутри оригинал (0.920 с
 * оригиналом, 0.033 со slowed); DXNOHU назван super slowed, внутри slowed.
 */
export function versionKind(text) {
  const t = String(text || '').toLowerCase()
  // Порядок важен: «super slowed» содержит «slowed», проверяем специфичное первым.
  if (/super[\s-]*slow/.test(t) || /ultra[\s-]*slow/.test(t)) return 'super-slowed'
  if (/slow/.test(t)) return 'slowed'
  if (/sped[\s-]*up|speed[\s-]*up|nightcore/.test(t)) return 'sped'
  if (/bass[\s-]*boost/.test(t)) return 'bass-boost'
  return 'original'
}

/**
 * Варианты запроса к Яндексу, от точного к широкому.
 *
 * Зачем. Полное имя файла сужает выдачу до одного результата: на
 * «DXNOHU - destiny (Super Slowed)» приходит 1 кандидат, на «DXNOHU destiny» —
 * шесть, включая нужную slowed-версию. Это та же болезнь, что суффикс « audio»
 * в чате №27: лишние символы в запросе ломают выдачу.
 *
 * Дешёво: поиск не скачивает ничего, поэтому можно пробовать несколько.
 */
export function searchVariants(text) {
  const base = String(text || '').trim()
  const out = []
  const push = (v) => {
    const t = v.replace(/\s+/g, ' ').trim()
    if (t.length > 1 && !out.includes(t)) out.push(t)
  }
  push(base)
  // Без скобок и их содержимого: «(Super Slowed)», «(Official)» — уточнения,
  // которых в базе Яндекса может не быть в том же написании.
  push(base.replace(/\([^)]*\)/g, ' '))
  // Дефисы и подчёркивания — в пробелы: «zany - slowed» -> «zany slowed».
  push(base.replace(/[-_–—]+/g, ' '))
  push(base.replace(/\([^)]*\)/g, ' ').replace(/[-_–—]+/g, ' '))
  // Первые три слова: если в названии длинный хвост, он только мешает.
  const words = base.replace(/\([^)]*\)/g, ' ').replace(/[-_–—]+/g, ' ').split(/\s+/).filter(Boolean)
  if (words.length > 3) push(words.slice(0, 3).join(' '))
  return out
}

/**
 * Все кандидаты поиска, а не первый.
 *
 * Зачем все. У трека бывает четыре версии: оригинал, slowed, super slowed,
 * sped up. Если первым в выдаче стоит не та, сравнение с ней даёт низкое
 * сходство и выносит «подмена» — хотя трек верный, просто другой версии.
 * Замер 2026-12-10: DXNOHU первый кандидат 0.053, третий 0.999.
 */
export async function ymSearchAll(text, token, limit = 6) {
  const seen = new Map()
  let firstError = null
  for (const q of searchVariants(text)) {
    if (seen.size >= limit) break
    try {
      const r = await fetch(`${YM_API}/search?text=${encodeURIComponent(q)}&type=all&page=0&nocorrect=false`, {
        headers: { Authorization: 'OAuth ' + token },
      })
      if (!r.ok) throw new Error('яндекс: ' + r.status)
      const j = await r.json()
      for (const t of (j.result?.tracks?.results || [])) {
        if (!seen.has(t.id)) seen.set(t.id, t)
        if (seen.size >= limit) break
      }
    } catch (e) {
      firstError = firstError || e
    }
  }
  // Ни один вариант не ответил — это ошибка, а не «ничего не нашлось».
  if (!seen.size && firstError) throw firstError
  return [...seen.values()].slice(0, limit)
}

async function ymSearch(text, token) {
  return (await ymSearchAll(text, token, 1))[0] || null
}

/**
 * Собирает ссылку на файл из XML download-info.
 *
 * Формат: `<host>/get-mp3/<s>/<ts><path>`. Именно `<path>`, а не `<p>`:
 * тега `<p>` в ответе нет вовсе, и подстановка пустого значения давала URL с
 * "undefined" на конце — nginx отвечал 410, и это выглядело как троттлинг
 * Яндекса. Замер 2026-12-10: с `<path>` приходит 4.1 МБ mp3, статус 200.
 * Тот же формат используется в ym-import.mjs, где скачивание работало всегда.
 *
 * @param {{host?: string, s?: string, ts?: string, path?: string}} parts
 * @param {string} ext  mp3 или aac
 * @returns {string} пустая строка, если части не собрались
 */
export function ymFileUrl(parts, ext = 'mp3') {
  const host = parts && parts.host
  const s = parts && parts.s
  const ts = parts && parts.ts
  const p = parts && parts.path
  // Любая пустая часть — битый URL; лучше явный отказ, чем запрос в никуда.
  if (!host || !s || !ts || !p) return ''
  return `https://${host}/get-${ext}/${s}/${ts}${p}`
}

async function ymDownload(trackId, albumId, out, token, attempts = 4) {
  for (let a = 0; a < attempts; a += 1) {
    try {
      const r = await fetch(`${YM_API}/tracks/${trackId}:${albumId}/download-info`, {
        headers: { Authorization: 'OAuth ' + token },
      })
      if (!r.ok) throw new Error('download-info ' + r.status)
      const items = (await r.json()).result || []
      const mp3 = items.filter((i) => i.codec === 'mp3').sort((x, y) => y.bitrateInKbps - x.bitrateInKbps)[0]
      const chosen = mp3 || items[0]
      if (!chosen) throw new Error('нет download-info')
      const xml = await (await fetch(chosen.downloadInfoUrl)).text()
      const get = (t) => (xml.match(new RegExp('<' + t + '>([^<]+)</' + t + '>')) || [])[1]
      const ext = chosen.codec === 'mp3' ? 'mp3' : 'aac'
      const url = ymFileUrl({ host: get('host'), s: get('s'), ts: get('ts'), path: get('path') }, ext)
      if (!url) throw new Error('download-info без host/s/ts/path')
      const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' } })
      if (!res.ok) throw new Error('download ' + res.status)
      fs.writeFileSync(out, Buffer.from(await res.arrayBuffer()))
      return true
    } catch (e) {
      if (a === attempts - 1) throw e
      await new Promise((r2) => setTimeout(r2, 4000 * (a + 1)))
    }
  }
  return false
}

function probeDuration(file) {
  try {
    return Number(execFileSync(FFPROBE, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file], { encoding: 'utf8' }).trim()) || 0
  } catch { return 0 }
}

/** Сравнение двух файлов по хромаграмме через librosa из venv эмбеддера. */
export function audioSimilarity(a, b) {
  const helper = path.join(WORK, 'cmp.py')
  if (!fs.existsSync(helper)) {
    fs.writeFileSync(helper, [
      'import sys, numpy as np, librosa, warnings, subprocess',
      "warnings.filterwarnings('ignore')",
      "SR=22050; HOP=512; FF=r'" + (C.paths.ffmpeg || 'ffmpeg').replace(/\\/g, '\\\\') + "'",
      'def load(p):',
      "    r=subprocess.run([FF,'-v','error','-i',p,'-ac','1','-ar',str(SR),'-f','s16le','-'],capture_output=True)",
      '    return np.frombuffer(r.stdout,dtype=np.int16).astype(np.float32)/32768.0 if r.stdout else None',
      'def chroma(p):',
      '    y=load(p)',
      '    if y is None or len(y)<SR: return None',
      '    return librosa.feature.chroma_cqt(y=y,sr=SR,hop_length=HOP,bins_per_octave=36)',
      'def best(a,b,ml=8.0):',
      '    lag=int(ml*SR/HOP); best=-1.0',
      '    n=min(a.shape[1],b.shape[1]); A,B=a[:,:n],b[:,:n]',
      '    for sh in range(-lag,lag+1,3):',
      '        if sh>=0: X,Y=A[:,sh:],B[:,:n-sh]',
      '        else: X,Y=A[:,:n+sh],B[:,-sh:]',
      '        if X.shape[1]<80: continue',
      '        cs=[]',
      '        for k in range(12):',
      '            x,y=X[k],Y[k]',
      '            if x.std()<1e-6 or y.std()<1e-6: continue',
      '            cs.append(float(np.corrcoef(x,y)[0,1]))',
      '        if cs: best=max(best,float(np.mean(cs)))',
      '    return best',
      'a=chroma(sys.argv[1]); b=chroma(sys.argv[2])',
      "print('nan' if a is None or b is None else f'{best(a,b):.4f}')",
    ].join('\n'))
  }
  const out = execFileSync(VENV, [helper, a, b], { encoding: 'utf8' }).trim()
  return Number(out)
}

function baseName(file) {
  return path.basename(file).replace(/\.(mp3|m4a|aac|flac|opus|wav)$/i, '')
}

/**
 * Сколько кандидатов скачивать на один файл.
 *
 * Один — дёшево, но врёт: у трека бывает четыре версии, и первая в выдаче
 * часто не та. Шесть — дорого (шесть полных треков на файл). Три — компромисс:
 * версия обычно в первой тройке, а дальше выдача уходит в чужие треки.
 */
const MAX_REFS = 3

/** Допуск длительности: тот же, что у кандидатов в импорте. */
function durTolerance(ourDur) {
  return Math.max(10, ourDur * 0.12)
}

/**
 * Проверка одного файла.
 *
 * Сначала длительности — они бесплатны и приходят из поиска. Потом звук,
 * но не по первому кандидату, а по всем, кто близок по длине: иначе «не та
 * версия» выглядит как подмена. Скачивание дорого, поэтому качаем не больше
 * MAX_REFS и останавливаемся, если уже нашли уверенное совпадение.
 */
async function auditOne({ base, local, token, audio }) {
  const ld = probeDuration(local)
  const row = { base, local: ld, source: null, diff: null, sim: null, verdict: '?', refs: 0, best: '' }

  const cands = await ymSearchAll(base.replace(/_/g, ' '), token)
  if (!cands.length) {
    row.verdict = 'нет в источнике'
    return row
  }

  // Сортируем по близости длительности: скорее всего та версия — там.
  const scored = cands.map((t) => ({ t, dur: Math.round((t.durationMs || 0) / 1000), d: Math.abs(ld - Math.round((t.durationMs || 0) / 1000)) }))
  scored.sort((a, b) => a.d - b.d)
  row.source = scored[0].dur
  row.diff = scored[0].d

  if (!audio) {
    // Дешёвый режим: только подозрения по секундам, приговора не выносим.
    row.verdict = row.diff > DUR_SUSPECT_SEC ? 'подозрение' : 'ок (по длительности)'
    return row
  }

  // Звук сверяем ВСЕГДА, а не только при расхождении секунд: дыра была именно
  // в совпавшей длине (GoldZoro 182.1 против 183.1 — и это подмена 0.020).
  let bestSim = -1
  let bestRef = null
  const tol = durTolerance(ld)
  // Сначала те, чья длина в допуске, потом остальные — но не больше MAX_REFS.
  const ordered = [...scored.filter((c) => c.d <= tol), ...scored.filter((c) => c.d > tol)]

  for (const c of ordered.slice(0, MAX_REFS)) {
    const ref = path.join(WORK, 'ref-' + c.t.id + '.mp3')
    try {
      if (!fs.existsSync(ref)) await ymDownload(c.t.id, c.t.albums?.[0]?.id, ref, token)
      row.refs += 1
      const sim = audioSimilarity(local, ref)
      if (sim > bestSim) {
        bestSim = sim
        bestRef = c
      }
      // Уже уверенно совпало — дальше качать незачем.
      if (bestSim >= 0.85) break
    } catch (e) {
      // Один кандидат не скачался — пробуем следующего, это не приговор.
      row.error = String(e.message).slice(0, 60)
    }
    await new Promise((r) => setTimeout(r, 2000))
  }

  if (bestSim < 0) {
    row.verdict = 'не проверено: ' + (row.error || 'эталон не скачался')
    return row
  }

  row.sim = bestSim
  row.source = bestRef.dur
  row.diff = bestRef.d
  row.best = `${bestRef.t.title} / ${(bestRef.t.artists || []).map((a) => a.name).join(', ')}`

  // Какая версия названа в файле и какая нашлась в источнике.
  const wantKind = versionKind(base)
  const gotKind = versionKind(bestRef.t.title)
  row.want = wantKind
  row.got = gotKind

  if (bestSim < AUDIO_MATCH_MIN) {
    row.verdict = 'ПОДМЕНА'
  } else if (wantKind !== gotKind) {
    // Звук тот же трек, но не та версия: назван slowed — внутри оригинал.
    // Сравнивать по секундам тут нельзя, у версий длина бывает одинаковой.
    row.verdict = 'не та версия'
  } else if (bestRef.d > DUR_SUSPECT_SEC) {
    // Версия та же, а секунды разошлись — тоже повод посмотреть глазами.
    row.verdict = 'не та версия'
  } else {
    row.verdict = 'ок'
  }
  return row
}

export async function audit({ audio = false, only = [], out = null } = {}) {
  const token = ymToken()
  if (!token) throw new Error('нет токена Яндекса: tools/.ym-token.json')
  fs.mkdirSync(WORK, { recursive: true })
  const files = fs.readdirSync(LIB)
    .filter((f) => /\.(mp3|m4a|aac|flac|opus|wav)$/i.test(f))
    .filter((f) => !only.length || only.some((o) => f.toLowerCase().includes(o.toLowerCase())))
    .sort()

  const rows = []
  for (const f of files) {
    const base = baseName(f)
    const local = path.join(LIB, f)
    let row
    try {
      row = await auditOne({ base, local, token, audio })
    } catch (e) {
      row = { base, local: probeDuration(local), source: null, diff: null, sim: null, verdict: 'ошибка: ' + String(e.message).slice(0, 50), refs: 0, best: '' }
    }
    rows.push(row)
    const d = row.diff == null ? '   —' : row.diff.toFixed(1).padStart(5)
    const s = row.sim == null ? '  —  ' : row.sim.toFixed(3)
    const refs = row.refs ? `${row.refs}` : ' '
    console.log(`${String(row.local.toFixed(1)).padStart(7)} ${row.source == null ? '    —' : row.source.toFixed(1).padStart(7)} ${d} ${s} ${refs} ${row.verdict.padEnd(18)} ${base}`)
  }

  const bad = rows.filter((r) => r.verdict === 'ПОДМЕНА')
  const wrongVer = rows.filter((r) => r.verdict === 'не та версия')
  const sus = rows.filter((r) => r.verdict === 'подозрение' || r.verdict.startsWith('не проверено'))
  console.log(`\nвсего: ${rows.length} | подмен: ${bad.length} | не та версия: ${wrongVer.length} | требуют внимания: ${sus.length}`)
  for (const r of bad) console.log(`  ПОДМЕНА       ${r.base}`)
  for (const r of wrongVer) console.log(`  НЕ ТА ВЕРСИЯ  ${r.base}  — назван ${r.want}, внутри ${r.got}: ${r.best}`)
  for (const r of sus) console.log(`  ${r.verdict.slice(0, 13).padEnd(13)} ${r.base}`)
  if (out) fs.writeFileSync(out, JSON.stringify(rows, null, 1))
  return rows
}

if (process.argv[1] && process.argv[1].endsWith('library-audit.mjs')) {
  const args = process.argv.slice(2)
  const audio = args.includes('--audio')
  const only = args.filter((a) => !a.startsWith('--'))
  audit({ audio, only, out: path.join(WORK, 'report.json') })
    .then((rows) => process.exit(rows.some((r) => r.verdict === 'ПОДМЕНА' || r.verdict === 'не та версия') ? 1 : 0))
    .catch((e) => { console.error(String(e.message || e)); process.exit(2) })
}
