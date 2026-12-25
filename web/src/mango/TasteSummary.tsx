import type { TasteInfo } from '../api'

export function TasteSummary({ taste }: { taste: TasteInfo | null }) {
  const p = taste?.playlist
  const w = taste?.wave
  return <div className="set-taste">
    <div className="set-taste-head">Чаще всего в истории</div>
    {taste?.artists.length ? taste.artists.slice(0, 3).map(a => (
      <div key={a.name} className="set-taste-row"><span>{a.name}</span><b>{a.count}</b></div>
    )) : <div className="set-taste-sub">Пока нет данных об исполнителях</div>}
    {p && <>
      <div className="set-taste-head">Плейлисты · {p.lists}</div>
      <div className="set-taste-row"><span>Исполнители</span><b>{p.artists}</b></div>
      <div className="set-taste-row"><span>Известно звучание</span><b>{p.matched} из {p.total}</b></div>
      <div className="set-taste-sub">Учитываем исполнителей и звучание распознанных треков. Дубли считаем один раз.</div>
    </>}
    {w && <>
      <div className="set-taste-head">Моя волна</div>
      {w.starts ? <>
        <div className="set-taste-row"><span>Автоматические запуски</span><b>{w.starts}</b></div>
        <div className="set-taste-row"><span>Дослушивания</span><b>{w.finishes}</b></div>
        <div className="set-taste-row"><span>Пропуски</span><b>{w.skips}</b></div>
        <div className="set-taste-row"><span>Лайки</span><b>{w.saves}</b></div>
      </> : <div className="set-taste-sub">Пока нет отдельных данных о «Моей волне».</div>}
    </>}
  </div>
}
