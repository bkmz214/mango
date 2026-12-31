import { useEffect, useState } from 'react'
import {
  clearYandexTaste,
  importYandexTaste,
  yandexTasteStatus,
  type YandexTasteStatus,
} from './yandexTaste'
import './YandexTasteImport.css'

type Props = { notify?: (text: string) => void; onRefresh?: () => void }

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e ?? '')) || 'Не удалось выполнить запрос'

function when(ts: number) {
  if (!ts) return ''
  try {
    return new Date(ts).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
  } catch { return '' }
}

function summary(s: YandexTasteStatus) {
  const c = s.counts
  const parts = [
    `история — ${c.historyEntries} записей (уникальных треков: ${c.historyTracks})`,
    `любимые артисты — ${c.likedArtists}`,
    `любимые альбомы — ${c.likedAlbums}`,
    `дизлайки — ${c.dislikedArtists}`,
  ]
  return parts.join(' · ')
}

export function YandexTasteImport({ notify, onRefresh }: Props) {
  const [status, setStatus] = useState<YandexTasteStatus | null>(null)
  const [loaded, setLoaded] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    let alive = true
    void yandexTasteStatus()
      .then((s) => { if (alive) { setStatus(s); setLoaded(true) } })
      .catch((e) => { if (alive) { setError(messageOf(e)); setLoaded(true) } })
    return () => { alive = false }
  }, [])

  async function run(kind: 'import' | 'clear') {
    setBusy(true); setError('')
    try {
      const next = kind === 'import' ? await importYandexTaste() : await clearYandexTaste()
      setStatus(next)
      const c = next.counts
      if (kind === 'clear') {
        notify?.('Импорт вкуса из Яндекса очищен — рекомендации снова опираются только на Mango.')
      } else if (c.historyEntries || c.likedArtists || c.likedAlbums || c.dislikedArtists) {
        notify?.(`Вкус из Яндекса обновлён: ${summary(next)}.`)
      } else {
        notify?.('Яндекс не вернул сигналов вкуса — профиль не изменился.')
      }
      onRefresh?.()
    } catch (e) {
      setError(messageOf(e))
    } finally {
      setBusy(false)
    }
  }

  if (loaded && !status && !error) return null
  const imported = Boolean(status?.imported)
  const expiredState = status?.state === 'expired'
  const canImport = Boolean(status?.authed) && !expiredState
  return <section className="ym-taste" aria-label="Вкус из Яндекса">
    <div className="ym-taste-head">
      <strong>Вкус из Яндекса</strong>
      <span>Только чтение: аккаунт и плейлисты в Яндексе не меняются.</span>
    </div>
    {!loaded && <small>Проверяю импорт…</small>}
    {loaded && status && !canImport && <div className="ym-taste-warn" aria-live="polite">
      {expiredState
        ? 'Сессия Яндекса истекла — войди заново, чтобы импортировать вкус.'
        : 'Яндекс Музыка не подключена — сначала войди в аккаунт.'}
    </div>}
    {status && imported && <div className="ym-taste-stats">
      <div>История: <b>{status.counts.historyEntries}</b> записей · уникальных треков: <b>{status.counts.historyTracks}</b></div>
      <div>Любимые артисты: <b>{status.counts.likedArtists}</b> · альбомы: <b>{status.counts.likedAlbums}</b> · дизлайки: <b>{status.counts.dislikedArtists}</b></div>
      {status.fetchedAt > 0 && <small>Обновлено {when(status.fetchedAt)} · сигналов в профиле: {status.events}</small>}
    </div>}
    {status && !imported && canImport && <small className="ym-taste-hint">
      Импорт ещё не делался. История, любимые артисты, альбомы и дизлайки из Яндекса добавятся в профиль вкуса и повлияют на волну.
    </small>}
    {status && imported && <small className="ym-taste-hint">
      Сигналы уже влияют на волну и рекомендации. Они не попадают в журнал прослушиваний Mango и не сбрасывают текущую сессию.
    </small>}
    {loaded && status && <div className="ym-taste-actions">
      <button type="button" className="btn btn-primary" disabled={busy || !canImport} onClick={() => void run('import')}>
        {busy ? 'Загружаю…' : imported ? 'Обновить из Яндекса' : 'Подтянуть из Яндекса'}
      </button>
      {imported && <button type="button" className="btn" disabled={busy} onClick={() => void run('clear')}>Очистить</button>}
    </div>}
    {error && <div className="ym-taste-error" role="alert">{error}</div>}
  </section>
}
