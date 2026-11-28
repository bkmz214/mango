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
export function isAiMarked(list, item) {
  return aiKeySet(list).has(aiKey(item))
}

