import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import './onboarding.css';
import ProfileBackup from './ProfileBackup';
import FirstRunHardware from './FirstRunHardware';
import { hubCall, ymLogin, ymStatus } from '../api';
import { previewYandex, transferYandex } from './yandexTransfer';

export type OnboardingChoice = { clusterIds: number[]; artists: string[]; trackIds?: number[]; likedIds?: number[]; playlistIds?: number[] };
type Track = ClusterSample & { preview?: string; cover?: string };

type ClusterSample = { id: number; artist: string; title: string };

type Cluster = {
  id: number;
  label: string;
  tag?: string;
  count: number;
  cover_url: string | null;
  samples: ClusterSample[];
};

const API = 'http://127.0.0.1:4540';
const MIN_CLUSTERS = 0;
const MAX_CLUSTERS = 5;

function toSamples(raw: unknown): ClusterSample[] {
  if (!Array.isArray(raw)) return [];
  const out: ClusterSample[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const r = item as Record<string, unknown>;
    const id = Number(r.id);
    if (!Number.isFinite(id)) continue;
    out.push({
      id,
      artist: typeof r.artist === 'string' ? r.artist : '',
      title: typeof r.title === 'string' ? r.title : '',
    });
  }
  return out;
}

/** Терпимый разбор ответа: массив кластеров или { clusters: [...] }. */
function toClusters(payload: unknown): Cluster[] {
  const raw = Array.isArray(payload)
    ? payload
    : payload && typeof payload === 'object' && Array.isArray((payload as { clusters?: unknown }).clusters)
      ? (payload as { clusters: unknown[] }).clusters
      : [];
  const out: Cluster[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const r = item as Record<string, unknown>;
    const id = Number(r.id);
    if (!Number.isFinite(id)) continue;
    const label = typeof r.label === 'string' && r.label.trim() ? r.label.trim() : `Кластер ${id}`;
    out.push({
      id,
      label,
      tag: typeof r.tag === 'string' && r.tag ? r.tag : undefined,
      count: Number.isFinite(Number(r.count)) ? Number(r.count) : 0,
      cover_url: typeof r.cover_url === 'string' && r.cover_url ? r.cover_url : null,
      samples: toSamples(r.samples),
    });
  }
  return out;
}

export default function Onboarding({ firstRun = false, onDone, prepare, refresh }: { firstRun?: boolean; onDone: (choice: OnboardingChoice | null) => void; prepare: () => Promise<boolean>; refresh: () => void }) {
  const [hardware, setHardware] = useState<'pending' | 'visible' | 'done'>('pending');
  const [clusters, setClusters] = useState<Cluster[]>([]);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [attempt, setAttempt] = useState(0);

  const [step, setStep] = useState<0 | 1 | 2 | 3 | 4>(0);
  const [restoring, setRestoring] = useState(false);
  const [tracks, setTracks] = useState<Track[]>([]);
  const [query, setQuery] = useState('');
  const [picks, setPicks] = useState<Track[]>([]);
  const [link, setLink] = useState('');
  const [lists, setLists] = useState<{title:string;url:string;liked:boolean}[]>([]);
  const [likedIds, setLikedIds] = useState<number[]>([]);
  const [playlistIds, setPlaylistIds] = useState<number[]>([]);
  const [login, setLogin] = useState<Awaited<ReturnType<typeof ymStatus>>>({ authed: false });
  const [stage, setStage] = useState('');
  const [imported, setImported] = useState<string[]>([]);
  const preview = useRef<HTMLAudioElement | null>(null);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; preview.current?.pause() } }, []);
  useEffect(() => {
    if (step !== 4) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    async function check() {
      const status = await ymStatus();
      if (!active) return;
      if (status.authed && status.state !== 'expired') setLogin(status);
      else timer = setTimeout(check, 2000);
    }
    void check();
    return () => { active = false; clearTimeout(timer) };
  }, [step]);
  const [selected, setSelected] = useState<number[]>([]);
  const [tileQuery, setTileQuery] = useState('');
  const [artists, setArtists] = useState<string[]>([]);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sugg, setSugg] = useState<{ name: string; count: number }[]>([]);
  const [popular, setPopular] = useState<{ name: string; count: number }[]>([]);
  const [suggOpen, setSuggOpen] = useState(false);
  const [suggTried, setSuggTried] = useState(false);
  const [suggIdx, setSuggIdx] = useState(-1);
  const [build, setBuild] = useState<{ done: number; total: number } | null>(null);

  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const ctrl = new AbortController();
    let alive = true;
    setStatus('loading');
    fetch(`${API}/onboarding/clusters`, { signal: ctrl.signal })
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
      })
      .then((data) => {
        if (!alive) return;
        const list = toClusters(data);
        setClusters(list);
        setStatus(list.length ? 'ready' : 'error');
      })
      .catch(() => {
        if (!alive) return;
        setStatus('error');
      });
    return () => {
      alive = false;
      ctrl.abort();
    };
  }, [attempt]);

  useEffect(() => {
    if (step === 2) inputRef.current?.focus();
  }, [step]);

  const toggle = useCallback((id: number) => {
    setSelected((prev) => {
      if (prev.includes(id)) return prev.filter((x) => x !== id);
      if (prev.length >= MAX_CLUSTERS) return prev;
      return [...prev, id];
    });
  }, []);

  const samples = useMemo(() => clusters.filter(c => selected.includes(c.id)).flatMap(c => c.samples), [selected, clusters]);
  const related = [...new Set(samples.map(s => s.artist).filter(Boolean))].slice(0, 12);
  const options = draft.trim() ? sugg : related.length ? related.map(name => ({ name, count: 1 })) : popular;
  useEffect(() => {
    if (step !== 3) return;
    let active = true;
    const params = new URLSearchParams({ q: query.trim() });
    artists.slice(0, 12).forEach(a => params.append('artist', a));
    samples.slice(0, 40).forEach(t => params.append('id', String(t.id)));
    const timer = setTimeout(async () => {
      try {
        const result = JSON.parse(await hubCall('/onboarding/tracks?' + params));
        if (active) setTracks(result.tracks || []);
      } catch { if (active) setError('Поиск недоступен. Можно продолжить с текущим выбором.') }
    }, 200);
    return () => { active = false; clearTimeout(timer); preview.current?.pause() };
  }, [step, query, artists, samples]);

  useEffect(() => {
    if (step !== 4 || !login.authed || login.state === 'expired') return;
    let active = true;
    void hubCall('/onboarding/collections','{}').then(raw => {
      const result = JSON.parse(raw);
      if (!Array.isArray(result.lists)) throw new Error();
      if (active) setLists(result.lists);
    }).catch(() => { if (active) setError('Коллекция недоступна. Вставьте ссылку или продолжите вручную.') });
    return () => { active = false };
  }, [step, login.authed, login.state]);

  async function importList() {
    setBusy(true); setError(null); setStage('Проверяем плейлист…');
    try {
      const list = await previewYandex(link.trim(), true);
      if (!alive.current) return;
      if (!list.existingId) await transferYandex(link.trim(), list, 'online', false);
      refresh();
      const rows = list.tracks as { artist?: string; title: string }[];
      const names = [...new Set(rows.map(t => t.artist?.trim()).filter((s): s is string => !!s))].slice(0, 10);
      const add = lists.some(l => l.url === link.trim() && l.liked) ? setLikedIds : setPlaylistIds;
      const ids = (list.matched || []).map(t => t.id);
      add(prev => [...new Set([...prev, ...ids])].slice(0,100));
      if (!ids.length) setArtists(prev => [...new Set([...prev, ...names])].slice(0, 20));
      setImported(prev => [...new Set([...prev, list.title])]);
      setLink('');
      if (!ids.length) setError(names.length ? 'Точных записей нет в каталоге. Учтём исполнителей.' : 'Плейлист добавлен. Уточните вкус вручную: исполнители не найдены.');
    } catch { setError('Не удалось обработать плейлист. Проверьте ссылку или выберите музыку вручную.') }
    finally { setBusy(false); setStage('') }
  }

  const addArtist = useCallback(() => {
    const name = draft.trim().replace(/\s+/g, ' ');
    if (!name) return;
    setArtists((prev) => (prev.some((a) => a.toLowerCase() === name.toLowerCase()) ? prev : [...prev, name]));
    setDraft('');
    setSugg([]);
    setSuggIdx(-1);
  }, [draft]);

  /** Выбрать подсказку из каталога. */
  const pickSuggestion = useCallback((name: string) => {
    const clean = String(name || '').trim();
    if (!clean) return;
    setArtists((prev) => (prev.some((a) => a.toLowerCase() === clean.toLowerCase()) ? prev : [...prev, clean]));
    setDraft('');
    setSugg([]);
    setSuggIdx(-1);
    inputRef.current?.focus();
  }, []);

  // Популярное в каталоге — показываем, пока поле пустое.
  useEffect(() => {
    if (step !== 2) return;
    const ctrl = new AbortController();
    fetch(`${API}/artists?limit=12`, { signal: ctrl.signal })
      .then((r) => (r.ok ? r.json() : { artists: [] }))
      .then((d: { artists?: { name: string; count: number }[] }) => {
        setPopular(Array.isArray(d?.artists) ? d.artists.filter((a) => a && a.name) : []);
      })
      .catch(() => {});
    return () => ctrl.abort();
  }, [step]);

  // Подсказки исполнителей из каталога: ищем по подстроке, началу слова и с опечатками.
  useEffect(() => {
    if (step !== 2) return;
    const q = draft.trim();
    if (!q) { setSugg([]); setSuggTried(false); setSuggIdx(-1); return; }
    setSuggTried(false);
    const ctrl = new AbortController();
    const t = setTimeout(() => {
      fetch(`${API}/artists?limit=8&q=${encodeURIComponent(q)}`, { signal: ctrl.signal })
        .then((r) => (r.ok ? r.json() : { artists: [] }))
        .then((d: { artists?: { name: string; count: number }[] }) => {
          const list = Array.isArray(d?.artists) ? d.artists : [];
          setSugg(list.filter((a) => a && a.name));
          setSuggTried(true);
          setSuggIdx(-1);
        })
        .catch(() => {});
    }, 160);
    return () => { clearTimeout(t); ctrl.abort(); };
  }, [draft, step]);

  const removeArtist = useCallback((name: string) => {
    setArtists((prev) => prev.filter((a) => a !== name));
  }, []);

  const canNext = selected.length >= MIN_CLUSTERS;

  const finish = useCallback(
    async (artistList: string[]) => {
      if (busy) return;
      preview.current?.pause();
      const choice: OnboardingChoice = { clusterIds: [...selected], artists: [...artistList], trackIds: picks.map(t => t.id), likedIds, playlistIds };
      setBusy(true);
      setError(null);
      setStage('Сохраняем твой выбор…');
      setBuild(null);
      try {
        // Через Rust-прокси: webview не пропускает cross-origin POST на хаб.
        const raw = await hubCall('/onboarding/choice', JSON.stringify(choice));
        const parsed = JSON.parse(raw) as { ok?: boolean; error?: string };
        if (!parsed || parsed.ok !== true) throw new Error(parsed?.error || 'save failed');
        setStage('Изучаем твой музыкальный вкус…');
        let ready = false;
        for (let i = 0; i < 60; i += 1) {
          await new Promise((r) => setTimeout(r, 700));
          if (!alive.current) return;
          try {
            const pRaw = JSON.parse(await hubCall('/onboarding/progress')) as { done?: number; total?: number; running?: boolean; artists?: number; saved?: boolean; error?: string };
            setBuild(pRaw.running && pRaw.total && pRaw.total > 0 ? { done: Number(pRaw.done) || 0, total: pRaw.total } : null);
            if (!pRaw.running) {
              ready = pRaw.saved === true && !pRaw.error;
              break;
            }
          } catch {
            break;
          }
        }
        if (!ready) { setError('Профиль пока не готов. Попробуйте ещё раз или измените выбор.'); return }
        setStage('Подбираем первую волну…');
        if (!await prepare()) { setError('Профиль сохранён. Волна пока пуста — попробуйте позже.'); return }
        if (alive.current) onDone(choice);
      } catch {
        setError('Не удалось сохранить выбор. Проверьте, что плеер запущен.');
      } finally {
        setBusy(false);
        setBuild(null);
      }
    },
    [busy, onDone, selected, picks, prepare, likedIds, playlistIds],
  );

  // Поиск по плиткам: русская подпись и служебный тег, без учёта регистра.
  const visibleTiles = useMemo(() => {
    const q = tileQuery.trim().toLowerCase();
    if (!q) return clusters;
    return clusters.filter((c) => c.label.toLowerCase().includes(q) || (c.tag || '').toLowerCase().includes(q));
  }, [clusters, tileQuery]);

  const counter = useMemo(() => {
    const n = selected.length;
    if (MIN_CLUSTERS > 0 && n < MIN_CLUSTERS) return `Выбрано ${n}. Нужно минимум ${MIN_CLUSTERS}, максимум ${MAX_CLUSTERS}.`;
    return `Выбрано ${n} из ${MAX_CLUSTERS}. Можно переходить дальше.`;
  }, [selected.length, MIN_CLUSTERS]);

  function go(next: typeof step) { preview.current?.pause(); setError(null); setStep(next) }
  function submitChoice() {
    if (firstRun && hardware === 'pending') {
      preview.current?.pause();
      setHardware('visible');
    } else void finish(artists);
  }
  const welcome = !restoring && step === 0;
  const hasChoice = !!(selected.length || artists.length || picks.length || likedIds.length || playlistIds.length);
  return (
    <div className="onb" role="dialog" aria-modal="true" aria-label={restoring ? 'Восстановление профиля' : hardware === 'visible' ? 'Режим анализа' : undefined} aria-labelledby={restoring || hardware === 'visible' ? undefined : 'onb-title'} onKeyDown={e => e.stopPropagation()}>
      <div className={`onb-panel${welcome || busy ? ' onb-centered' : ''}`}>
        {(welcome || busy) && <img className="onb-logo" src="/logo.png" alt="" width={80} height={80} />}
        {restoring ? <ProfileBackup onBack={() => setRestoring(false)} /> : hardware === 'visible' ? (
          <FirstRunHardware onContinue={() => { setHardware('done'); void finish(artists) }} />
        ) : busy ? <div className="onb-build" role="status" aria-live="polite" aria-atomic="true">
          <h1 id="onb-title" className="onb-title">{stage}</h1>
          {build ? <>
            <progress aria-label="Анализ исполнителей" value={build.done} max={build.total} />
            <p className="onb-build-note">Исполнители: {build.done} из {build.total}</p>
          </> : <progress aria-label={stage} />}
        </div> : <>
        {step === 0 && <><div className="onb-intro"><p className="onb-kicker">Mango Music</p><h1 className="onb-title" id="onb-title">Давай познакомимся с твоей музыкой</h1>
          <p className="onb-sub">Подберём первую волну по твоей коллекции или любимым песням.</p></div>
          <div className="onb-row"><button className="onb-btn onb-btn-primary" onClick={() => go(4)}>Перенести из Яндекс Музыки</button>
          <button className="onb-btn" onClick={() => go(1)}>Настроить самостоятельно</button></div>
          {'__TAURI_INTERNALS__' in window && <div className="onb-row">
            <button className="onb-btn" onClick={() => setRestoring(true)}>Восстановить профиль из .mango</button>
          </div>}</>}
        {step === 4 && <><h1 id="onb-title" className="onb-title">Яндекс Музыка</h1>
          {login.authed && login.state !== 'expired' ? <><p className="onb-sub">Выбери плейлист или вставь ссылку. Добавим без скачивания. Уже добавленные списки не заменяем.</p>
            {lists.length > 0 && <select aria-label="Коллекция Яндекс Музыки" className="onb-input" value={link} onChange={e => setLink(e.target.value)}><option value="">Выбрать из коллекции</option>{lists.map(l => <option key={l.url} value={l.url}>{l.title}</option>)}</select>}
            <input className="onb-input" placeholder="Ссылка на плейлист" value={link} onChange={e => setLink(e.target.value)} />
            <button className="onb-btn" disabled={!link.trim()} onClick={importList}>Добавить плейлист</button>
            {imported.map(title => <p key={title}>Добавлено: {title}</p>)}
            {hasChoice && <button className="onb-btn onb-btn-primary" onClick={submitChoice}>Собрать волну</button>}</> : <>
            <button className="onb-btn" onClick={async () => { const r = await ymLogin(); if (r.error) setError('Не удалось войти. Попробуйте ещё раз.'); else setLogin({ authed: !!r.already, code:r.code, url:r.url }) }}>Получить код</button>
            {login.code && <p>{login.code} <a href={login.url} target="_blank" rel="noreferrer">Войти в Яндекс</a></p>}</>}
          <button className="onb-link" onClick={() => go(1)}>Уточнить вручную</button></>}
        {(step === 1 || step === 2) &&
        <header className="onb-head">
          <div>
            <p className="onb-kicker">Шаг {step} из 3</p>
            <h1 className="onb-title" id="onb-title">
              {step === 1 ? 'С чего начнём?' : 'Кого вы слушаете?'}
            </h1>
            <p className="onb-sub">
              {step === 1
                ? 'Выберите до пяти жанров или сразу переходите к артистам.'
                : 'Артист или группа — выбери из подсказок или впиши сам. Шаг можно пропустить.'}
            </p>
          </div>
        </header>}

        {step === 1 && status === 'loading' && (
          <div className="onb-grid" aria-busy="true" aria-label="Загрузка подборок">
            {Array.from({ length: 8 }, (_, i) => (
              <div className="onb-skel" key={i} />
            ))}
          </div>
        )}

        {step === 1 && status === 'error' && (
          <div className="onb-state">
            <p className="onb-state-title">Подборки не загрузились</p>
            <p className="onb-state-sub">Сервер каталога не ответил. Можно повторить или продолжить без выбора.</p>
            <div className="onb-row">
              <button type="button" className="onb-btn onb-btn-primary" onClick={() => setAttempt((n) => n + 1)}>
                Повторить
              </button>
              <button
                type="button"
                className="onb-btn"
                onClick={() => go(2)}
              >
                Пропустить
              </button>
            </div>
          </div>
        )}

        {step === 1 && status === 'ready' && (
          <>
            <div className="onb-search">
              <input
                className="onb-input onb-search-input"
                type="search"
                value={tileQuery}
                onChange={(e) => setTileQuery(e.target.value)}
                placeholder="Поиск жанра — фонк, хаус, хардстайл…"
                aria-label="Поиск по подборкам"
              />
              {tileQuery ? (
                <button type="button" className="onb-link" onClick={() => setTileQuery('')}>
                  Сбросить
                </button>
              ) : (
                <span className="onb-hint">{clusters.length} подборок</span>
              )}
            </div>
            {visibleTiles.length === 0 && (
              <p className="onb-hint">Ничего не нашлось. Сбросьте поиск или впишите артиста на следующем шаге.</p>
            )}
            <div className="onb-grid" role="group" aria-label="Подборки">
              {visibleTiles.map((c) => {
                const on = selected.includes(c.id);
                const disabled = !on && selected.length >= MAX_CLUSTERS;
                return (
                  <button
                    type="button"
                    key={c.id}
                    className="onb-tile"
                    aria-pressed={on}
                    aria-label={`${c.label}, треков: ${c.count}`}
                    disabled={disabled}
                    onClick={() => toggle(c.id)}
                  >
                    {on && <span className="onb-tick" aria-hidden="true" />}
                    <span className="onb-tile-label">{c.label}</span>
                  </button>
                );
              })}
            </div>

            <footer className="onb-foot">
              <p className="onb-counter" aria-live="polite">
                {counter}
              </p>
              <div className="onb-row">
                <button type="button" className="onb-link" onClick={() => setStep(2)}>
                  Ничего не подходит — введу артистов сам
                </button>
                <button
                  type="button"
                  className="onb-btn onb-btn-primary"
                  disabled={!canNext}
                  onClick={() => setStep(2)}
                >
                  Далее
                </button>
              </div>
            </footer>
          </>
        )}

        {step === 2 && (
          <>
            <div className="onb-artists">
              <div className="onb-add">
                <input
                  ref={inputRef}
                  className="onb-input"
                  type="text"
                  value={draft}
                  placeholder="Например, Кино"
                  aria-label="Имя исполнителя"
                  onChange={(e) => { setDraft(e.target.value); setSuggOpen(true); }}
                  onFocus={() => setSuggOpen(true)}
                  onBlur={() => window.setTimeout(() => setSuggOpen(false), 150)}
                  onKeyDown={(e) => {
                    if (e.key === 'ArrowDown' && options.length) {
                      e.preventDefault();
                      setSuggOpen(true);
                      setSuggIdx((i) => (i + 1) % options.length);
                      return;
                    }
                    if (e.key === 'ArrowUp' && options.length) {
                      e.preventDefault();
                      setSuggOpen(true);
                      setSuggIdx((i) => (i <= 0 ? options.length - 1 : i - 1));
                      return;
                    }
                    if (e.key === 'Escape') { setSuggOpen(false); setSuggIdx(-1); return; }
                    if (e.key === 'Enter' || e.key === ',') {
                      e.preventDefault();
                      if (suggIdx >= 0 && options[suggIdx]) pickSuggestion(options[suggIdx].name);
                      else addArtist();
                    }
                    if (e.key === 'Backspace' && !draft && artists.length) {
                      removeArtist(artists[artists.length - 1]);
                    }
                  }}
                />
                <button type="button" className="onb-btn" onClick={addArtist} disabled={!draft.trim()}>
                  Добавить
                </button>
                {suggOpen && (options.length > 0 || (draft.trim() !== '' && suggTried)) && (
                  <ul className="onb-sugg" role="listbox" aria-label="Подсказки исполнителей">
                    {!draft.trim() && <li className="onb-sugg-head">Из твоей библиотеки и каталога</li>}
                    {options.length === 0 && (
                      <li className="onb-sugg-empty">
                        Такого нет в каталоге и библиотеке — добавь как есть, кнопкой «Добавить».
                      </li>
                    )}
                    {options.map((sg, i) => (
                      <li key={sg.name}>
                        <button
                          type="button"
                          role="option"
                          aria-selected={i === suggIdx}
                          className={'onb-sugg-row' + (i === suggIdx ? ' on' : '')}
                          onMouseDown={(e) => { e.preventDefault(); pickSuggestion(sg.name); }}
                        >
                          <span className="onb-sugg-name">{sg.name}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              {artists.length ? (
                <ul className="onb-chips" aria-label="Выбранные исполнители">
                  {artists.map((a) => (
                    <li className="onb-chip" key={a}>
                      <span>{a}</span>
                      <button
                        type="button"
                        className="onb-chip-x"
                        aria-label={`Убрать ${a}`}
                        onClick={() => removeArtist(a)}
                      >
                        ×
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="onb-hint">Пока никого нет. Пропустите шаг, если не хотите перечислять.</p>
              )}
            </div>

            <footer className="onb-foot">
              <p className="onb-counter">
                Исполнителей: {artists.length}
              </p>
              <div className="onb-row">
                <button type="button" className="onb-btn" onClick={() => setStep(1)} disabled={busy}>
                  Назад
                </button>
                <button
                  type="button"
                  className="onb-btn onb-btn-primary"
                  onClick={() => { if (draft.trim()) addArtist(); go(3) }}
                >
                  Далее
                </button>
              </div>
            </footer>
          </>
        )}
        {step === 3 && <><p className="onb-kicker">Шаг 3 из 3</p><h1 id="onb-title" className="onb-title">Какие песни тебе нравятся?</h1>
          <p className="onb-sub">Выбери до 10 записей. Можно продолжить без песен.</p>
          <input className="onb-input" placeholder="Поиск песни или исполнителя" value={query} onChange={e => setQuery(e.target.value)} />
          <div style={{overflowY:'auto', maxHeight:'38vh'}}>{[...picks, ...tracks.filter(t => !picks.some(p => p.id === t.id))].map(t => {
            const picked = picks.some(p => p.id === t.id);
            return <div key={t.id} className="onb-row">{t.cover && <img src={t.cover} width={36} height={36} alt="" />}
              <button className="onb-btn" aria-pressed={picked} disabled={!picked && picks.length >= 10} onClick={() => setPicks(picked ? picks.filter(p => p.id !== t.id) : [...picks, t])}>{picked ? '✓ ' : ''}{t.artist} — {t.title}</button>
              {t.preview && <button className="onb-link" onClick={() => { const old = preview.current; old?.pause(); if (old?.src === t.preview) { preview.current = null; return } const audio = new Audio(t.preview); preview.current = audio; void audio.play().catch(() => setError('Фрагмент недоступен')) }}>Фрагмент</button>}</div>
          })}</div><div className="onb-row"><button className="onb-btn" onClick={() => go(2)}>Назад</button><button className="onb-btn onb-btn-primary" disabled={!hasChoice} onClick={submitChoice}>Собрать волну</button></div></>}
        {error && <div className="onb-error" role="alert">{error}</div>}
        <div className="onb-row">{step !== 0 && <button className="onb-link" onClick={() => go(0)}>К выбору способа</button>}
        <button className="onb-link" onClick={() => onDone(null)}>Пропустить и начать слушать</button></div>
        </>}
      </div>
    </div>
  );
}
