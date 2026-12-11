// Страж от повторения бага «второй запрос к экстрактору внутри первого».
//
// Что случилось 2026-12-11. Фильтр «только музыка» сначала спрашивал
// категорию ролика ОТДЕЛЬНЫМ запросом к экстрактору — и делал это внутри
// ytPick, который уже занимал слот лимитера. Живой python-процесс обрабатывает
// один запрос за раз: второй вставал в его очередь, упирался в таймаут,
// процесс перезапускался, и всё повторялось.
//
// Симптом был не «медленно», а «не работает вовсе»: /yt-url висел 120+ секунд
// вместо 4.4, в системе жило 13 python-процессов. Владелец увидел это как
// «песни не грузятся».
//
// Почему тест, а не только комментарий. Соблазн «спросить ещё разик» вернётся:
// категория, длительность, проверка живости — каждый раз кажется, что дешевле
// дозапросить. Здесь зафиксировано правило: один вызов экстрактора на одну
// задачу, всё нужное — из того же ответа.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const HUB = readFileSync(new URL('./hub-server.mjs', import.meta.url), 'utf8')
const PY = readFileSync(new URL('./yt-extract.py', import.meta.url), 'utf8')

/** Тело функции по имени: от объявления до следующей функции верхнего уровня. */
function bodyOf(src, name) {
  const start = src.indexOf('function ' + name + '(')
  if (start < 0) return ''
  const rest = src.slice(start + 1)
  const end = rest.search(/\n(?:function |async function |const [a-zA-Z]+ = |\/\*\*)/)
  return end < 0 ? rest : rest.slice(0, end)
}

test('ytExtractUrl делает РОВНО один вызов экстрактора', () => {
  const body = bodyOf(HUB, 'ytExtractUrl')
  assert.ok(body.length > 100, 'ytExtractUrl не найдена — тест ослеп')
  const calls = (body.match(/extractor\([^)]*\)\.extract\(/g) || []).length
  assert.equal(calls, 1, `вызовов экстрактора ${calls}, а обязан быть один: второй встанет в очередь к тому же процессу и повесит воспроизведение`)
})

test('ytExtractUrl берёт категорию из того же ответа, а не отдельным запросом', () => {
  const body = bodyOf(HUB, 'ytExtractUrl')
  assert.match(body, /r\.categories/, 'категория обязана браться из ответа экстрактора')
  assert.match(body, /isMusicCategory/, 'фильтр «только музыка» обязан быть на месте')
})

test('режима verify в экстракторе больше нет', () => {
  // Именно он и был вторым запросом. Если кто-то вернёт его — тест объяснит,
  // почему так делать нельзя, ещё до того, как владелец скажет «не грузится».
  assert.doesNotMatch(PY, /mode == 'verify'/, 'режим verify вернулся: это второй запрос к тому же процессу')
  assert.doesNotMatch(PY, /ydl_verify/, 'отдельный YoutubeDL для проверки вернулся')
})

test('экстрактор отдаёт категории в режиме по id — фильтр бесплатен', () => {
  // Категория приходит в том же ответе, что и ссылка. Если это поле уберут,
  // фильтр «только музыка» молча перестанет работать.
  assert.match(PY, /'categories': info\.get\('categories'\) or \[\]/, 'категории пропали из ответа экстрактора')
})

test('каждый вызов extractor() внутри одной функции — не больше одного', () => {
  // Общее правило, из которого вырос баг. Исключение — сам фабричный метод
  // и места, где вызовы идут последовательно по разным задачам (ytPick
  // перебирает варианты запроса, это разные поиски, а не вложенность).
  const fns = ['ytExtractUrl', 'videoCategories']
  for (const name of fns) {
    const body = bodyOf(HUB, name)
    if (!body) continue
    const calls = (body.match(/extractor\([^)]*\)\.extract\(/g) || []).length
    assert.ok(calls <= 1, `в ${name} вызовов экстрактора ${calls} — вложенный вызов вешает процесс`)
  }
})
