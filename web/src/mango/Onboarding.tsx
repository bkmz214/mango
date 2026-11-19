import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import './onboarding.css';
import { hubCall } from '../api';

export type OnboardingChoice = { clusterIds: number[]; artists: string[] };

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
const MIN_CLUSTERS = 3;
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

export default function Onboarding({ onDone }: { onDone: (choice: OnboardingChoice) => void }) {
  const [clusters, setClusters] = useState<Cluster[]>([]);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [attempt, setAttempt] = useState(0);

  const [step, setStep] = useState<1 | 2>(1);
  const [selected, setSelected] = useState<number[]>([]);
  const [tileQuery, setTileQuery] = useState('');
  const [artists, setArtists] = useState<string[]>([]);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<OnboardingChoice | null>(null);
  const [sugg, setSugg] = useState<{ name: string; count: number }[]>([]);
  const [popular, setPopular] = useState<{ name: string; count: number }[]>([]);
  const [suggOpen, setSuggOpen] = useState(false);
  const [suggTried, setSuggTried] = useState(false);
  const [suggIdx, setSuggIdx] = useState(-1);
  const [build, setBuild] = useState<{ done: number; total: number; running: boolean; note?: string } | null>(null);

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

  const options = draft.trim() ? sugg : popular;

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
      const choice: OnboardingChoice = { clusterIds: [...selected], artists: [...artistList] };
      setBusy(true);
      setError(null);
      setPending(null);
      setBuild({ done: 0, total: artistList.length, running: true });
      try {
        // Через Rust-прокси: webview не пропускает cross-origin POST на хаб.
        const raw = await hubCall('/onboarding/choice', JSON.stringify(choice));
        const parsed = JSON.parse(raw) as { ok?: boolean; error?: string };
        if (!parsed || parsed.ok !== true) throw new Error(parsed?.error || 'save failed');
        // Выбор уже сохранён; ждём, пока фон досчитает векторы, и показываем прогресс.
        let matched = -1;
        let tried = 0;
        for (let i = 0; i < 60; i += 1) {
          await new Promise((r) => setTimeout(r, 700));
          try {
            const pRaw = JSON.parse(await hubCall('/onboarding/progress')) as { done?: number; total?: number; running?: boolean; artists?: number; saved?: boolean; error?: string };
            setBuild({ done: Number(pRaw.done) || 0, total: Number(pRaw.total) || artistList.length, running: Boolean(pRaw.running) });
            if (!pRaw.running) {
              tried = Number(pRaw.total) || artistList.length;
              matched = Number(pRaw.artists) || 0;
              const note = pRaw.error
                ? 'Сервис вкуса не ответил: ' + pRaw.error
                : tried > 0 && matched < tried
                  ? `Треки нашлись у ${matched} из ${tried} артистов`
                  : '';
              if (note) {
                setBuild({ done: Number(pRaw.done) || tried, total: tried, running: false, note });
                await new Promise((r) => setTimeout(r, 1600));
              }
              break;
            }
          } catch {
            break;
          }
        }
        onDone(choice);
      } catch {
        setError('Не удалось сохранить выбор. Проверьте, что плеер запущен.');
        setPending(choice);
      } finally {
        setBusy(false);
      }
    },
    [busy, onDone, selected],
  );

  // Поиск по плиткам: русская подпись и служебный тег, без учёта регистра.
  const visibleTiles = useMemo(() => {
    const q = tileQuery.trim().toLowerCase();
    if (!q) return clusters;
    return clusters.filter((c) => c.label.toLowerCase().includes(q) || (c.tag || '').toLowerCase().includes(q));
  }, [clusters, tileQuery]);

  const counter = useMemo(() => {
    const n = selected.length;
    if (n < MIN_CLUSTERS) return `Выбрано ${n}. Нужно минимум ${MIN_CLUSTERS}, максимум ${MAX_CLUSTERS}.`;
    return `Выбрано ${n} из ${MAX_CLUSTERS}. Можно переходить дальше.`;
  }, [selected.length]);

  return (
    <div className="onb" role="dialog" aria-modal="true" aria-labelledby="onb-title">
      <div className="onb-panel">
        <header className="onb-head">
          <div>
            <p className="onb-kicker">Шаг {step} из 2</p>
            <h1 className="onb-title" id="onb-title">
              {step === 1 ? 'С чего начнём?' : 'Кого вы слушаете?'}
            </h1>
            <p className="onb-sub">
              {step === 1
                ? 'Выберите 3–5 подборок — по ним соберём первый профиль вкуса.'
                : 'Артист или группа — выбери из подсказок или впиши сам. Шаг можно пропустить.'}
            </p>
          </div>
        </header>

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
                onClick={() => onDone({ clusterIds: [], artists: [] })}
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

            {busy && build && build.total > 0 && (
              <div className="onb-build" role="status" aria-live="polite">
                <p className="onb-hint">
                  {build.note ? 'Готово' : `Изучаю вкус: ${Math.min(build.done, build.total)} из ${build.total} артистов`}
                </p>
                {build.note && <p className="onb-build-note">{build.note}</p>}
                <div className="onb-build-track">
                  <div
                    className="onb-build-fill"
                    style={{ width: Math.round((Math.min(build.done, build.total) / Math.max(1, build.total)) * 100) + '%' }}
                  />
                </div>
              </div>
            )}

            {error && (
              <div className="onb-error" role="alert">
                <p>{error}</p>
                {pending && (
                  <button type="button" className="onb-link" onClick={() => onDone(pending)}>
                    Продолжить без сохранения
                  </button>
                )}
              </div>
            )}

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
                  className="onb-btn"
                  onClick={() => finish([])}
                  disabled={busy || pending !== null}
                >
                  Пропустить
                </button>
                <button
                  type="button"
                  className="onb-btn onb-btn-primary"
                  onClick={() => finish(artists)}
                  disabled={busy || pending !== null}
                >
                  {busy ? 'Сохраняем…' : 'Готово'}
                </button>
              </div>
            </footer>
          </>
        )}
      </div>
    </div>
  );
}
