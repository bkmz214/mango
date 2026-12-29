/**
 * Лестница деградации волны.
 *
 * Правило владельца: пустой ответ хаба — не повод показывать пустоту. Сначала
 * пробуем шире, и каждый шаг честно помечаем в UI, а не подменяем молча.
 *
 * Порядок (док docs/DESIGN-NEXT-CHAT-6.md, часть 2):
 *   1. волна по профилю вкуса (как было);
 *   2. пусто → ослабить фильтр услышанного: 14 → 7 → 0 дней;
 *   3. пусто → детерминированная выборка каталога без профиля;
 *   4. пусто → локальная библиотека;
 *   5. совсем пусто → сообщение с тем, что делать.
 * Если есть звуковой вкус, останавливаемся после шага 2: короткая выдача лучше подмены.
 *
 * Модуль чистый: каталог, локальный микс и фильтры приходят функциями. Так
 * лестница проверяется тестом на заглушках, без живого хаба и сети.
 */

/**
 * Ослабление фильтра услышанного: 14 дней → 7 → не фильтровать вовсе.
 *
 * ВАЖНО: «снять фильтр» — это 0, а не null. В heardIds() null означает
 * «исключить всю историю» (режим «Только новое»), то есть САМЫЙ СТРОГИЙ фильтр.
 * Первая версия лестницы передавала null и делала ровно наоборот: вместо
 * расширения сужала выдачу. 0 оставляет в исключениях только дизлайки.
 */
export const HEARD_STEPS = [14, 7, 0]

const HEARD_LABEL = {
  7: 'фильтр 7 дней',
  0: 'без фильтра',
}

/**
 * Шаги для конкретного `scope`.
 *
 * `own` («только моё») ограничен библиотекой и сохранёнными плейлистами.
 * `new` («только новое») сохраняет фильтр всей истории на каждой ступени.
 */
export function waveAttempts(scope) {
  if (scope === 'own') return [{ step: 1, kind: 'local', label: '' }]
  if (scope === 'new') {
    return [
      { step: 1, kind: 'catalog', scope: 'new', heardDays: null, onlyNew: true, label: '' },
      { step: 2, kind: 'catalog', scope: 'new', heardDays: null, onlyNew: true, noProfile: true, label: 'без профиля' },
    ]
  }
  return [
    { step: 1, kind: 'catalog', scope: 'all', heardDays: 14, onlyNew: false, label: '' },
    { step: 2, kind: 'catalog', scope: 'all', heardDays: 7, onlyNew: false, label: HEARD_LABEL[7] },
    { step: 3, kind: 'catalog', scope: 'all', heardDays: 0, onlyNew: false, label: HEARD_LABEL[0] },
    { step: 4, kind: 'catalog', scope: 'all', heardDays: 0, onlyNew: false, noProfile: true, label: 'без профиля' },
    { step: 5, kind: 'local', label: 'из библиотеки' },
  ]
}

/** Текст, когда не помогла ни одна ступень: не «пусто», а «вот что сделать». */
export const EMPTY_HINT =
  'Волна пуста: в каталоге нет треков с векторами, а библиотека не дала ни одного. ' +
  'Запусти пополнение каталога или добавь треки в библиотеку.'

/**
 * Пройти лестницу до первого непустого ответа.
 *
 * @param {object} p
 * @param {string} p.scope           all | own | new
 * @param {(opts: object) => any} p.catalog   шаг каталога; возвращает null или { results, ... }
 * @param {() => any} p.local                 локальный микс; возвращает { results, ... }
 * @param {(list: any[]) => any[]} [p.clean]  финальные фильтры (дизлайки, ИИ-метки, exclude)
 * @returns {Promise<{results: any[], degraded: null | {step: number, label: string}, meta: object, error: string}>}
 */
export async function buildWaveLadder({ scope, catalog, local, playlists, clean, onboarding = false, target = 1 } = {}) {
  const attempts = waveAttempts(scope).filter(a => !onboarding || (a.kind === 'catalog' && !a.noProfile))
  const filter = typeof clean === 'function' ? clean : (x) => x
  let best = null
  let guarded = null
  for (const a of attempts) {
    if (guarded && (a.noProfile || a.kind === 'local')) break
    let got = null
    try {
      got = a.kind === 'local' ? await local() : await catalog(a)
    } catch {
      got = null
    }
    if (got?.tasteGuarded) guarded = got
    let raw = (got && Array.isArray(got.results)) ? got.results : []
    if (scope === 'own' && playlists) {
      const seen = new Set(raw.map(track => String(track.id ?? track.songId)))
      const saved = playlists().flatMap(list => list.tracks || []).filter(track => {
        if (!track?.id || !track.title || seen.has(String(track.id))) return false
        seen.add(String(track.id))
        return true
      })
      raw = raw.concat(saved)
    }
    const results = raw.length ? filter(raw) : []
    if (!results.length) continue
    const batch = {
      results,
      // Шаг 1 — обычная волна, помечать нечего. Всё дальше — честная деградация.
      degraded: a.step > 1 && a.label ? { step: a.step, label: a.label } : null,
      meta: got && typeof got === 'object' ? got : {},
      error: '',
    }
    if (results.length >= target) return batch
    if (!best || results.length > best.results.length) best = batch
  }
  if (best) return best
  if (guarded) return { results: [], degraded: null, meta: guarded, error: '' }
  const error = scope === 'own' ? 'Нет подходящих треков в библиотеке и сохранённых плейлистах.'
    : scope === 'new' ? 'Нет подходящих новых треков.' : EMPTY_HINT
  return { results: [], degraded: null, meta: {}, error }
}
