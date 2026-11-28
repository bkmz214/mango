// Проверка распознавания ИИ-треков по тегам. Правило живёт в web/src/ai-tags.ts.
// Снимаем только те аннотации, которые есть в файле; если форма изменится —
// импорт упадёт с понятной ошибкой, а не тихо пропустит проверку.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const raw = readFileSync(new URL('../web/src/ai-tags.ts', import.meta.url), 'utf8')
const js = raw
  .replace(/^export type Tagged = .*$/m, '')
  .replace(/: string\[\] = \[/, ' = [')
  .replace(/raw: unknown\): string\[\]/, 'raw)')
  .replace(/t: Tagged\): boolean/, 't)')
  .replace(/\(x as \{ name\?: unknown \}\)/, '(x)')

if (js === raw) throw new Error('аннотации типов не снялись — тест не проверит код')

const mod = await import('data:text/javascript,' + encodeURIComponent(js))

test('жанр с маркером ИИ распознаётся', () => {
  assert.equal(mod.isAiTagged({ genres: [{ name: 'AI' }] }), true)
  assert.equal(mod.isAiTagged({ genres: ['suno'] }), true)
})

test('комментарий с маркером распознаётся', () => {
  assert.equal(mod.isAiTagged({ comment: 'generated with Suno v4' }), true)
  assert.equal(mod.isAiTagged({ comment: 'Сгенерировано нейросетью' }), true)
})

test('обычные жанры не считаются ИИ', () => {
  assert.equal(mod.isAiTagged({ genres: ['phonk', 'slowed'] }), false)
  assert.equal(mod.isAiTagged({ comment: 'любимая песня' }), false)
})

test('пустые теги — не ИИ: нет данных, а не догадка', () => {
  assert.equal(mod.isAiTagged({}), false)
  assert.equal(mod.isAiTagged({ genres: [], comment: '' }), false)
  assert.equal(mod.isAiTagged({ genres: [], comment: '', moods: [] }), false)
  assert.equal(mod.isAiTagged(undefined), false)
})

test('слово, содержащее ai, но не равное ему, не срабатывает', () => {
  assert.equal(mod.isAiTagged({ comment: 'air guitar' }), false)
  assert.equal(mod.isAiTagged({ genres: ['drain'] }), false)
})
