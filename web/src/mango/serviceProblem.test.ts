import { describe, expect, it } from 'vitest'
import { canRetryEmbedder, describeServiceProblem } from './serviceProblem'

describe('состояние сервисов и ручной повтор модели рекомендаций', () => {
  it('предлагает повтор только при missing (модель не загрузилась), но не во время загрузки и при чужом порте', () => {
    expect(canRetryEmbedder({ embedder: { state: 'missing', detail: '404' } })).toBe(true)
    expect(canRetryEmbedder({ embedder: { state: 'downloading', detail: 'модель рекомендаций: 40%' } })).toBe(false)
    expect(canRetryEmbedder({ embedder: { state: 'ok', detail: 'уже запущен' } })).toBe(false)
    expect(canRetryEmbedder({ embedder: { state: 'foreign', detail: 'порт 8090 занят другой программой' } })).toBe(false)
    expect(canRetryEmbedder({})).toBe(false)
  })

  it('сохраняет текст прогресса и подробную причину проблемы для баннера', () => {
    expect(describeServiceProblem({ embedder: { state: 'downloading', detail: 'модель рекомендаций: 42%' } })).toBe('модель рекомендаций: 42%')
    const text = describeServiceProblem({ embedder: { state: 'missing', detail: 'модель ещё не опубликована (404) — нажмите «Повторить»' } })
    expect(text).toContain('эмбеддер')
    expect(text).toContain('404')
  })
})
