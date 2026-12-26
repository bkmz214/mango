// Ручные пометки «этот трек сгенерирован ИИ».
//
// Почему ручные: в этой библиотеке все 49 файлов перекодированы ffmpeg (TSSE=Lavf),
// поэтому C2PA-подписи Suno и исходные теги стёрты — определять нечего. Аудио-
// детекторы на lossy-перекодировке из YouTube врут, поэтому обещать автоматику
// было бы обманом. Пользователь помечает сам, один раз.
//
// Формат файла: [{ artist, title, at }]. Ключ — artist|title в нижнем регистре,
// как у дизлайков, чтобы «Artist — Title» и «artist — title» были одним треком.

/** Ключ трека: artist|title, нижний регистр, пробелы схлопнуты. */
export function aiKey(x) {
  const norm = (s) => String(s || '').toLowerCase().replace(/\s+/g, ' ').trim()
  return norm(x?.artist) + '|' + norm(x?.title)
}

/** Добавить пометку. Возвращает новый список; повторная пометка не дублируется. */
export function addAiMark(list, item) {
  const clean = Array.isArray(list) ? list.filter((x) => x && aiKey(x) !== aiKey(item)) : []
  if (!item?.title) return clean
  return [{ artist: String(item.artist || ''), title: String(item.title || ''), at: Number(item.at) || Date.now() }, ...clean].slice(0, 500)
}

/** Снять пометку. */
export function removeAiMark(list, item) {
  if (!Array.isArray(list)) return []
  const key = aiKey(item)
  return list.filter((x) => x && aiKey(x) !== key)
}

/** Множество ключей для быстрой проверки на фронте/сервере. */
export function aiKeySet(list) {
  return new Set((Array.isArray(list) ? list : []).filter(Boolean).map(aiKey))
}

/** Есть ли трек в пометках. */
/** Есть ли трек в пометках. */
export function isAiMarked(list, item) {
  return aiKeySet(list).has(aiKey(item))
}

/**
 * Название без суффиксов замедления/ускорения/реверберации.
 * Помечают ИИ-трек «zany - slowed», а хаб/поиск играет ту же генерацию «Zany»
 * или «Zany (Slowed)» — базовый ключ ловит эту же запись того же артиста,
 * но не трогает одноимённый трек другого артиста и обычные ремиксы.
 */
export function cleanAiTitle(title) {
  return String(title || '').toLowerCase()
    .replace(/\s*[\(\[]([^\)\]]*slowed[^\)\]]*|[^\)\]]*sped\s*up[^\)\]]*|[^\)\]]*reverb[^\)\]]*|[^\)\]]*nightcore[^\)\]]*|[^\)\]]*daycore[^\)\]]*)[\)\]]/g, ' ')
    .replace(/\s+-\s+(?:slowed|slowed down|sped up|reverb|nightcore).*$/, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/** Базовый ключ из строки ключа aiKey (`artist|title`); для коротких названий (<2) — только точный ключ. */
export function aiBaseKeyFromKey(key) {
  const k = String(key || '')
  const bar = k.indexOf('|')
  if (bar < 1) return ''
  const t = cleanAiTitle(k.slice(bar + 1))
  // Основной артист: пометка «DJ SENSX — zany - slowed» должна скрывать и фит
  // «DJ SENSX & WiNDeiL — Zany», но не трек «Sean Slick — Zany» по одному названию.
  const lead = k.slice(0, bar).split(/\s*(?:,|&|\bfeat\.?|\bft\.?)\s*/i)[0].trim()
  return t.length >= 2 && lead ? lead + '|' + t : ''
}
