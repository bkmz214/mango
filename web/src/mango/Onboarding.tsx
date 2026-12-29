import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { ArrowLeft, ArrowRight, Check, CheckCircle2, Disc3, ExternalLink, Link2, Music2, Play, Plus, Search, X } from 'lucide-react';
import './onboarding.css';
import SelectMenu from './SelectMenu';
import ProfileBackup from './ProfileBackup';
import { hubCall, ymLogin, ymStatus } from '../api';
import { previewYandex, transferYandex } from './yandexTransfer';

function pluralRu(n: number, one: string, few: string, many: string): string {
  const m10 = Math.abs(n) % 10;
  const m100 = Math.abs(n) % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 10 || m100 >= 20)) return few;
  return many;
}

/** Спокойный оттенок жанра: живой цвет только внутри плитки, каркас остаётся тёмным. */
function genreTone(label: string): string {
  const s = label.toLowerCase();
  if (/фонк|хард|дрифт|рейв|дабстеп|драм|брейк/.test(s)) return '#f47c92';
  if (/хаус|техно|электрон|дип|транс|псай|idm|electro/.test(s)) return '#67c6f7';
  if (/рэп|реп|хип|трэп|хипхоп|русск/.test(s)) return '#f2a65a';
  if (/рок|альт|инди|метал|панк|гранж/.test(s)) return '#a9d982';
  if (/джаз|блюз|чилл|lo-?fi|лоуфай|соул|r&b/.test(s)) return '#c5a8ff';
  if (/поп|шансон|клуб/.test(s)) return '#f7b2d0';
  return '#a78bfa';
}

function waveBars(seed: number): number[] {
  const base = [7, 13, 18, 11, 16, 9];
  return [0, 1, 2, 3, 4].map(i => base[(seed + i * 2) % base.length]);
}

export type OnboardingChoice = { clusterIds: number[]; tags?: string[]; artists: string[]; trackIds?: number[]; likedIds?: number[]; playlistIds?: number[] };
type GenreChoice = number | string;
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
// Hub может последовательно ждать артистов, жанры и уже запущенный анализ трека.
const PROFILE_WAIT_MS = 5 * 60_000;

function genreChoice(tile: Cluster): GenreChoice { return tile.tag || tile.id; }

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
      tag: typeof r.tag === 'string' ? r.tag.trim().toLowerCase() || undefined : undefined,
      count: Number.isFinite(Number(r.count)) ? Number(r.count) : 0,
      cover_url: typeof r.cover_url === 'string' && r.cover_url ? r.cover_url : null,
      samples: toSamples(r.samples),
    });
  }
  return out;
}

export default function Onboarding({ firstRun = false, onDone, prepare, refresh }: { firstRun?: boolean; onDone: (choice: OnboardingChoice | null) => void; prepare: () => Promise<boolean | string | { done: number; total: number }>; refresh: () => void }) {
  const [clusters, setClusters] = useState<Cluster[]>([]);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [attempt, setAttempt] = useState(0);

  const [step, setStep] = useState<0 | 1 | 2 | 3 | 4>(0);
  const [restoring, setRestoring] = useState(false);
  const [tracks, setTracks] = useState<Track[]>([]);
  const [query, setQuery] = useState('');
  const [picks, setPicks] = useState<Track[]>([]);
  const [link, setLink] = useState('');
  const [songLink, setSongLink] = useState('');
  const [pending, setPending] = useState<{url:string; list:Awaited<ReturnType<typeof previewYandex>>} | null>(null);
  const [lists, setLists] = useState<{title:string;url:string;liked:boolean}[]>([]);
  const [likedIds, setLikedIds] = useState<number[]>([]);
  const [playlistIds, setPlaylistIds] = useState<number[]>([]);
  const [login, setLogin] = useState<Awaited<ReturnType<typeof ymStatus>>>({ authed: false });
  const [stage, setStage] = useState('');
  const [imported, setImported] = useState<{title:string; result:string}[]>([]);
  const preview = useRef<HTMLAudioElement | null>(null);
  const alive = useRef(true);
  const touched = useRef(false);
  const prefilled = useRef(false);
  const profileRequest = useRef<{ choice: string; id: string } | null>(null);
  useEffect(() => { alive.current = true; return () => { alive.current = false; preview.current?.pause() } }, []);
  useEffect(() => {
    if (firstRun || prefilled.current) return;
    let cancelled = false;
    void hubCall('/onboarding/status').then(raw => {
      const d = JSON.parse(raw || '{}');
      const c = d?.choice; 
      if (!c || cancelled || touched.current) return;
      prefilled.current = true;
      const ids = Array.isArray(c.clusterIds) ? c.clusterIds.filter((id: unknown) => typeof id === 'number') : [];
      const tags = Array.isArray(c.tags) ? c.tags.filter((tag: unknown) => typeof tag === 'string' && tag) : [];
      setSelected([...ids, ...tags]);
      if (Array.isArray(c.artists)) setArtists(c.artists);
      if (Array.isArray(c.likedIds)) setLikedIds(c.likedIds);
      if (Array.isArray(c.playlistIds)) setPlaylistIds(c.playlistIds);
      if (Array.isArray(c.trackIds) && c.trackIds.length) {
        return hubCall('/onboarding/tracks?' + c.trackIds.map((id: number) => 'id=' + encodeURIComponent(id)).join('&'))
          .then(r => {
            const tracks = JSON.parse(r || '{}')?.tracks;
            if (!cancelled && !touched.current && Array.isArray(tracks)) setPicks(tracks.slice(0, 10));
          });
      }
    }).catch(() => { /* нет сохранённого выбора — начинаем с чистого листа */ });
    return () => { cancelled = true };
  }, [firstRun]);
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
  const [genrePicks, setSelected] = useState<GenreChoice[]>([]);
  const [tileQuery, setTileQuery] = useState('');
  const [artists, setArtists] = useState<string[]>([]);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState<'import' | 'profile' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [savedChoice, setSavedChoice] = useState<string | null>(null);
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

  const selected = useMemo(() => {
    const tagsById = new Map(clusters.filter(c => c.tag).map(c => [c.id, c.tag!]));
    return [...new Set(genrePicks.map(key => typeof key === 'number' ? tagsById.get(key) || key : key))];
  }, [clusters, genrePicks]);

  const toggle = useCallback((id: GenreChoice) => {
    touched.current = true;
    if (selected.includes(id)) setSelected(selected.filter(x => x !== id));
    else if (selected.length < MAX_CLUSTERS) setSelected([...selected, id]);
  }, [selected]);

  const samples = useMemo(() => clusters.filter(c => selected.includes(genreChoice(c))).flatMap(c => c.samples), [selected, clusters]);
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

  async function importList(kind: 'playlist'|'song' = 'playlist') {
    if (busy) return;
    const url = pending?.url ?? (kind === 'song' ? songLink : link).trim();
    touched.current = true;
    setBusy('import'); setError(null); setStage(pending ? 'Добавляем в Mango…' : kind === 'song' ? 'Проверяем песню…' : 'Проверяем плейлист…');
    try {
      if (!pending) {
        const list = await previewYandex(url, true, kind);
        if (alive.current) setPending({url, list});
        return;
      }
      const {list} = pending;
      const added = await transferYandex(url, list, 'online', false);
      if (!alive.current) return;
      setPending(null);
      refresh();
      const rows = list.tracks as { artist?: string; title: string }[];
      const matchedArtists = new Set((list.matched || []).map(t => t.artist?.trim().toLowerCase()));
      const names = [...new Set(rows.map(t => t.artist?.trim()).filter((s): s is string => !!s && !matchedArtists.has(s.toLowerCase())))].slice(0, 10);
      const add = lists.some(l => l.url === url && l.liked) ? setLikedIds : setPlaylistIds;
      const ids = (list.matched || []).map(t => t.id);
      add(prev => [...new Set([...prev, ...ids])].slice(0,100));
      if (names.length) setArtists(prev => [...new Set([...prev, ...names])].slice(0, 20));
      const missed = (list.omitted || 0) + (list.missing?.length || 0);
      const title = list.kind === 'song' ? `${rows[0].artist} — ${rows[0].title}` : list.title;
      const repeated = list.count - (added ?? list.count);
      const result = `Добавлено: ${added ?? list.count}${missed ? ` · Пропущено: ${missed}` : ''}${repeated ? ` · Уже в списке: ${repeated}` : ''}`;
      setImported(prev => [...prev, {title, result}]);
      if (list.kind === 'song') setSongLink(''); else setLink('');
      if (!ids.length && !names.length) setError('Добавь любимого исполнителя, чтобы мы могли подобрать музыку.');
    } catch (e) { setError(e instanceof Error ? e.message : 'Не удалось обработать ссылку Яндекса.') }
    finally { setBusy(null); setStage('') }
  }

  const addArtist = useCallback(() => {
    touched.current = true;
    const name = draft.trim().replace(/\s+/g, ' ');
    if (!name) return;
    setArtists((prev) => (prev.some((a) => a.toLowerCase() === name.toLowerCase()) ? prev : [...prev, name]));
    setDraft('');
    setSugg([]);
    setSuggIdx(-1);
    setSuggOpen(false);
  }, [draft]);

  /** Выбрать подсказку из каталога. */
  const pickSuggestion = useCallback((name: string) => {
    touched.current = true;
    const clean = String(name || '').trim();
    if (!clean) return;
    setArtists((prev) => (prev.some((a) => a.toLowerCase() === clean.toLowerCase()) ? prev : [...prev, clean]));
    setDraft('');
    setSugg([]);
    setSuggIdx(-1);
    inputRef.current?.focus();
    setSuggOpen(false);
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
    touched.current = true;
    setArtists((prev) => prev.filter((a) => a !== name));
  }, []);

  const canNext = selected.length >= MIN_CLUSTERS;

  const choice: OnboardingChoice = { clusterIds: selected.filter(id => typeof id === 'number'),
    tags: selected.filter(id => typeof id === 'string'), artists, trackIds: picks.map(t => t.id), likedIds, playlistIds };
  const choiceBody = JSON.stringify(choice);
  const canRetry = savedChoice === choiceBody;
  if (savedChoice !== null && !canRetry) setSavedChoice(null);
  const submitLabel = canRetry ? 'Повторить подбор волны' : 'Собрать волну';

  async function submitChoice() {
    if (busy) return;
    preview.current?.pause();
    setBusy('profile');
    setError(null);
    setStage(canRetry ? 'Подбираем первую волну…' : 'Сохраняем твой выбор…');
    setBuild(null);
    try {
      if (!canRetry) {
        if (profileRequest.current?.choice !== choiceBody) profileRequest.current = { choice: choiceBody, id: crypto.randomUUID() };
        const requestId = profileRequest.current.id;
        // Через Rust-прокси: webview не пропускает cross-origin POST на хаб.
        const raw = await hubCall('/onboarding/choice', JSON.stringify({ ...choice, requestId }));
        if (!alive.current) return;
        const parsed = JSON.parse(raw) as { ok?: boolean; error?: string };
        if (!parsed || parsed.ok !== true) throw new Error(parsed?.error || 'save failed');
        setStage('Изучаем твой музыкальный вкус…');
        let ready = false;
        const started = Date.now();
        while (Date.now() - started < PROFILE_WAIT_MS) {
          await new Promise((r) => setTimeout(r, Date.now() - started < 10_000 ? 700 : 2000));
          if (!alive.current) return;
          try {
            const pRaw = JSON.parse(await hubCall('/onboarding/progress')) as { requestId?: string; done?: number; total?: number; running?: boolean; saved?: boolean; error?: string };
            if (!alive.current) return;
            if (pRaw.requestId !== requestId) {
              setError('Не удалось продолжить анализ. Нажмите «Собрать волну», чтобы повторить запрос.');
              return;
            }
            setBuild(pRaw.running && pRaw.total && pRaw.total > 0 ? { done: Number(pRaw.done) || 0, total: pRaw.total } : null);
            if (pRaw.running === false) {
              profileRequest.current = null;
              ready = pRaw.saved === true && !pRaw.error;
              if (!ready) { setError('Анализ не нашёл достаточно данных о вкусе. Повторите попытку или измените выбор.'); return }
              break;
            }
          } catch {
            // Потеря ответа не отменяет уже запущенный в Hub анализ.
          }
        }
        if (!alive.current) return;
        if (!ready) { setError('Нет подтверждения, что анализ завершён. Повторите запрос — Mango продолжит тот же анализ, если он ещё идёт.'); return }
      }
      if (!alive.current) return;
      setStage('Подбираем первую волну…');
      setSavedChoice(choiceBody);
      let prepared: Awaited<ReturnType<typeof prepare>> = false;
      const deadline = Date.now() + 90_000;
      try {
        while (alive.current) {
          prepared = await prepare();
          if (!alive.current || typeof prepared !== 'object') break;
          setStage('Вкус сохранён. Готовим каталог…');
          setBuild(prepared);
          if (Date.now() >= deadline) break;
          await new Promise(r => setTimeout(r, 2000));
        }
      } catch { /* сохранённый профиль можно использовать для повтора */ }
      if (!alive.current) return;
      if (prepared === true) { setSavedChoice(null); onDone(choice); }
      else if (typeof prepared === 'string') setError(`Профиль сохранён. ${prepared}`);
      else if (typeof prepared === 'object') setError('Профиль сохранён. Каталог ещё готовится — можно вернуться к подбору позже.');
    } catch {
      if (alive.current) setError('Не удалось подтвердить сохранение. Проверьте, что плеер запущен, и повторите запрос.');
    } finally {
      if (alive.current) { setBusy(null); setBuild(null); }
    }
  }

  // Поиск по плиткам: русская подпись и служебный тег, без учёта регистра.
  const visibleTiles = useMemo(() => {
    const q = tileQuery.trim().toLowerCase();
    if (!q) return clusters;
    return clusters.filter((c) => c.label.toLowerCase().includes(q) || (c.tag || '').toLowerCase().includes(q));
  }, [clusters, tileQuery]);

  function go(next: typeof step) { preview.current?.pause(); setPending(null); setError(null); setStep(next) }
  const welcome = !restoring && step === 0;
  const hasChoice = !!(selected.length || artists.length || picks.length || likedIds.length || playlistIds.length);
  return (
    <div className="onb" role="dialog" aria-modal="true" aria-label={restoring ? 'Восстановление профиля' : undefined} aria-labelledby={restoring ? undefined : 'onb-title'} onKeyDown={e => e.stopPropagation()}>
      <div className={`onb-panel${welcome || busy ? ' onb-centered' : step !== 1 ? ' onb-panel-narrow' : ''}`}>
        {(welcome || busy) && <img className="onb-logo" src="/logo.png" alt="" width={80} height={80} />}
        {restoring ? <ProfileBackup onBack={() => setRestoring(false)} /> : busy ? <div className="onb-build" role="status" aria-live="polite" aria-atomic="true">
          <h1 id="onb-title" className="onb-title">{stage}</h1>
          {build ? <>
            <progress aria-label={stage.startsWith('Вкус сохранён') ? 'Подготовка каталога' : 'Анализ исполнителей'} value={build.done} max={build.total} />
            <p className="onb-build-note">{stage.startsWith('Вкус сохранён') ? 'Треков для подбора' : 'Исполнители'}: {build.done} из {build.total}</p>
          </> : <progress aria-label={stage} />}
          {busy === 'profile' && <button type="button" className="onb-link" onClick={() => onDone(null)}>Перейти в приложение</button>}
        </div> : <>
        {step === 0 && <><div className="onb-intro"><p className="onb-kicker">Mango Music</p><h1 className="onb-title" id="onb-title">Давай познакомимся с твоей музыкой</h1>
          <p className="onb-sub">Подберём первую волну по твоей коллекции или любимым песням.</p></div>
          <div className="onb-row"><button className="onb-btn onb-btn-primary" onClick={() => go(4)}>Перенести из Яндекс Музыки</button>
          <button className="onb-btn" onClick={() => go(1)}>Настроить самостоятельно</button></div>
          {'__TAURI_INTERNALS__' in window && <div className="onb-row">
            <button className="onb-btn" onClick={() => setRestoring(true)}>Восстановить профиль из .mango</button>
          </div>}</>}
        {step === 4 && <div className="onb-ym-wrap">
          <header className="onb-head">
            <div>
              <p className="onb-kicker">Перенос коллекции</p>
              <h1 id="onb-title" className="onb-title">Яндекс Музыка</h1>
              <p className="onb-sub">Выбери плейлист или вставь ссылку на плейлист или песню. Добавим без скачивания.</p>
            </div>
            <span className="onb-ym-mark" aria-hidden="true"><Disc3 size={22} strokeWidth={1.6} /></span>
          </header>
            <div className="onb-ym">
              <div className="onb-ym-card">
                {pending ? <>
                  <strong>{pending.list.kind === 'song' ? `${pending.list.tracks[0].artist} — ${pending.list.tracks[0].title}` : pending.list.title}</strong>
                  <p>К переносу: {pending.list.count} · Пропущено: {(pending.list.omitted ?? 0) + (pending.list.missing?.length ?? 0)}</p>
                  <div className="onb-ym-actions">
                    <button type="button" className="onb-btn onb-btn-primary" onClick={() => void importList()}>Подтвердить перенос</button>
                    <button type="button" className="onb-btn" onClick={() => {setPending(null); setError(null)}}>Отмена</button>
                  </div>
                </> : <>
                {login.authed && login.state !== 'expired' && lists.length > 0 && (
                  <div className="onb-field-group">
                    <span className="onb-label">Плейлист из коллекции</span>
                    <SelectMenu
                      ariaLabel="Коллекция Яндекс Музыки"
                      className="onb-select"
                      icon={<Music2 size={16} strokeWidth={1.8} />}
                      placeholder="Выбрать из коллекции"
                      value={lists.some(l => l.url === link) ? link : ''}
                      options={lists.map(l => ({ value: l.url, label: l.title, hint: l.liked ? 'Лайки' : undefined }))}
                      onChange={setLink}
                    />
                  </div>
                )}
                {login.authed && login.state !== 'expired' && lists.length > 0 && <div className="onb-or" aria-hidden="true"><span>или вставь ссылку</span></div>}
                <div className="onb-url-box">
                  <Link2 size={17} strokeWidth={1.8} className="onb-url-icon" aria-hidden="true" />
                  <input
                    placeholder="Ссылка на плейлист"
                    aria-label="Ссылка на плейлист"
                    value={link}
                    onChange={e => setLink(e.target.value)}
                  />
                  {link && <button type="button" className="onb-url-clear" aria-label="Очистить ссылку" onClick={() => setLink('')}><X size={14} strokeWidth={2} /></button>}
                </div>
                <div className="onb-ym-actions">
                  <button type="button" className="onb-btn onb-btn-primary" disabled={!link.trim()} onClick={() => void importList()}><Plus size={17} strokeWidth={2.2} />Добавить плейлист</button>
                  <button type="button" className="onb-btn onb-btn-ghost" onClick={() => go(1)}>Уточнить вручную</button>
                </div>
                {login.authed && login.state !== 'expired' && <><div className="onb-url-box">
                  <Link2 size={17} className="onb-url-icon" aria-hidden="true" />
                  <input aria-label="Ссылка на песню" placeholder="Ссылка на песню" value={songLink} onChange={e => setSongLink(e.target.value)} />
                </div>
                <button type="button" className="onb-btn onb-btn-primary" disabled={!songLink.trim()} onClick={() => void importList('song')}>Добавить песню</button></>}
                </>}
                {imported.length > 0 && (
                  <ul className="onb-imported" aria-label="Добавленная музыка">
                    {imported.map(({title, result}, i) => (
                      <li key={i} className="onb-imported-item">
                        <CheckCircle2 size={18} strokeWidth={2} className="onb-imported-ic" aria-hidden="true" />
                        <span>{title}</span>
                        <em>{result}</em>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              {!pending && (!login.authed || login.state === 'expired') && (
              <div className="onb-ym-card onb-ym-login">
                <p className="onb-sub">Публичную ссылку можно добавить без входа. Для лайков и личных плейлистов войди в Яндекс Музыку.</p>
                <div className="onb-row">
                  <button type="button" className="onb-btn onb-btn-primary" onClick={async () => { const r = await ymLogin(); if (r.error) setError('Не удалось войти. Попробуйте ещё раз.'); else setLogin({ authed: !!r.already, code:r.code, url:r.url }) }}>Получить код</button>
                </div>
                {login.code && (
                  <div className="onb-ym-code">
                    <code>{login.code}</code>
                    {login.url && <a href={login.url} target="_blank" rel="noreferrer" onClick={async event => {
                      if (!('__TAURI_INTERNALS__' in window)) return;
                      event.preventDefault();
                      const url = event.currentTarget.href;
                      setError(null);
                      try {
                        const tauri = window.__TAURI_INTERNALS__ as { invoke: (cmd: string, args: { url: string }) => Promise<void> };
                        await tauri.invoke('open_yandex_login', { url });
                      } catch {
                        setError('Не удалось открыть браузер. Откройте https://ya.ru/device вручную и введите код.');
                      }
                    }}>Войти в Яндекс<ExternalLink size={14} strokeWidth={1.8} /></a>}
                  </div>
                )}
              </div>
              )}
              <footer className="onb-foot">
                <p className="onb-counter">{hasChoice ? 'Коллекция выбрана — можно собрать волну.' : 'Можно перенести несколько плейлистов подряд.'}</p>
                {!pending && hasChoice && (
                  <div className="onb-row">
                    <button type="button" className="onb-btn onb-btn-primary" onClick={submitChoice}>{submitLabel}<ArrowRight size={16} strokeWidth={2} /></button>
                  </div>
                )}
              </footer>
            </div>
        </div>}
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
          <ol className="onb-steps" aria-label={`Шаг ${step} из 3`}>
            {['Жанры', 'Артисты', 'Песни'].map((label, i) => (
              <li key={label} className={`onb-step${step === i + 1 ? ' on' : ''}`}><i>{i + 1}</i><span>{label}</span></li>
            ))}
          </ol>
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
              <div className="onb-search-box">
                <Search size={16} strokeWidth={1.8} aria-hidden="true" />
                <input
                  type="text"
                  value={tileQuery}
                  onChange={(e) => setTileQuery(e.target.value)}
                  placeholder="Поиск жанра — фонк, хаус, хардстайл…"
                  aria-label="Поиск по подборкам"
                />
                {tileQuery && <button type="button" className="onb-url-clear" aria-label="Сбросить поиск" onClick={() => setTileQuery('')}><X size={14} strokeWidth={2} /></button>}
              </div>
              {tileQuery ? (
                <span className="onb-count-pill">{visibleTiles.length} из {clusters.length}</span>
              ) : (
                <span className="onb-count-pill">{clusters.length} подборок</span>
              )}
            </div>
            {visibleTiles.length === 0 && (
              <p className="onb-hint">Ничего не нашлось. Сбросьте поиск или впишите артиста на следующем шаге.</p>
            )}
            <div className="onb-grid" role="group" aria-label="Подборки">
              {visibleTiles.map((c, idx) => {
                const choice = genreChoice(c);
                const on = selected.includes(choice);
                const disabled = !on && selected.length >= MAX_CLUSTERS;
                const tone = genreTone(c.label);
                return (
                  <button
                    type="button"
                    key={c.id}
                    className="onb-tile"
                    aria-pressed={on}
                    aria-label={`${c.label}, треков: ${c.count}`}
                    disabled={disabled}
                    onClick={() => toggle(choice)}
                    style={{ '--tone': tone, '--i': Math.min(idx, 28) } as CSSProperties}
                  >
                    <span className="onb-tile-top">
                      <span className="onb-eq" aria-hidden="true">
                        {waveBars(c.id).map((h, bar) => <i key={bar} style={{ height: h }} />)}
                      </span>
                      <span className="onb-check" aria-hidden="true">
                        <svg viewBox="0 0 16 16" width="11" height="11"><path d="M3.4 8.3l2.9 2.9 6.3-6.6" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" /></svg>
                      </span>
                    </span>
                    <span className="onb-tile-label">{c.label}</span>
                    {c.count > 0 && <span className="onb-tile-meta">{c.count.toLocaleString('ru-RU')} {pluralRu(c.count, 'трек', 'трека', 'треков')}</span>}
                  </button>
                );
              })}
            </div>
            {artists.length > 0 && (
              <ul className="onb-chips" aria-label="Выбранные исполнители">
                {artists.map((a) => <li className="onb-chip" key={a}><span>{a}</span></li>)}
              </ul>
            )}
            {selected.length > 0 && (
              <div className="onb-picked" aria-label="Выбранные жанры">
                {selected.map(id => {
                  const c = clusters.find(x => genreChoice(x) === id);
                  return (
                    <button type="button" key={id} className="onb-pick-chip" onClick={() => toggle(id)}>
                      {c?.label || (typeof id === 'string' ? id : `Жанр ${id}`)}<X size={13} strokeWidth={2.2} aria-hidden="true" />
                    </button>
                  );
                })}
              </div>
            )}

            <footer className="onb-foot">
              <div className="onb-counter-box">
                <p className="onb-counter" aria-live="polite">
                  {MIN_CLUSTERS > 0 && selected.length < MIN_CLUSTERS
                    ? `Выбрано ${selected.length} · нужно минимум ${MIN_CLUSTERS}`
                    : selected.length
                      ? `Выбрано ${selected.length} из ${MAX_CLUSTERS}`
                      : 'Пока ничего не выбрано — можно просто идти дальше'}
                </p>
                <span className="onb-meter" aria-hidden="true">
                  {Array.from({ length: MAX_CLUSTERS }, (_, i) => <i key={i} className={i < selected.length ? 'on' : ''} />)}
                </span>
              </div>
              <div className="onb-row">
                <button type="button" className="onb-btn onb-btn-ghost" onClick={() => setStep(2)}>
                  Ввести артистов сам
                </button>
                <button
                  type="button"
                  className="onb-btn onb-btn-primary"
                  disabled={!canNext}
                  onClick={() => setStep(2)}
                >
                  Далее<ArrowRight size={16} strokeWidth={2} />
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
                <button type="button" className="onb-btn" onClick={() => setStep(1)}>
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
        {step === 3 && <>
          <header className="onb-head">
            <div>
              <p className="onb-kicker">Шаг 3 из 3</p>
              <h1 id="onb-title" className="onb-title">Какие песни тебе нравятся?</h1>
              <p className="onb-sub">Выбери до 10 записей. Можно продолжить без песен.</p>
            </div>
            <ol className="onb-steps" aria-label="Шаг 3 из 3">
              {['Жанры', 'Артисты', 'Песни'].map((label, i) => (
                <li key={label} className={`onb-step${i === 2 ? ' on' : ''}`}><i>{i + 1}</i><span>{label}</span></li>
              ))}
            </ol>
          </header>
          <div className="onb-search">
            <div className="onb-search-box">
              <Search size={17} strokeWidth={1.9} aria-hidden="true" />
              <input type="text" placeholder="Поиск песни или исполнителя" aria-label="Поиск песни или исполнителя" value={query} onChange={e => setQuery(e.target.value)} />
              {query && <button type="button" className="onb-search-clear" aria-label="Очистить поиск" onClick={() => setQuery('')}><X size={14} strokeWidth={2} /></button>}
            </div>
          </div>
          <div className="onb-tracks" style={{overflowY:'auto', maxHeight:'min(44vh, 400px)'}}>
            {[...picks, ...tracks.filter(t => !picks.some(p => p.id === t.id))].map(t => {
              const picked = picks.some(p => p.id === t.id);
              const togglePick = () => { touched.current = true; setPicks(picked ? picks.filter(p => p.id !== t.id) : [...picks, t]); };
              return <div key={t.id} className={`onb-track${picked ? ' on' : ''}`}>
                {t.cover ? <img className="onb-track-cover" src={t.cover} width={44} height={44} alt="" /> : <span className="onb-track-cover onb-track-cover-empty"><Music2 size={18} strokeWidth={1.7} /></span>}
                <button type="button" className="onb-track-pick" aria-pressed={picked} disabled={!picked && picks.length >= 10} onClick={togglePick}>{t.artist} — {t.title}</button>
                {t.preview && <button type="button" className="onb-track-preview" onClick={() => { const old = preview.current; old?.pause(); if (old?.src === t.preview) { preview.current = null; return } const audio = new Audio(t.preview); preview.current = audio; void audio.play().catch(() => setError('Фрагмент недоступен')) }}><Play size={12} strokeWidth={2.2} />Фрагмент</button>}
                <button type="button" className={`onb-check-btn${picked ? ' on' : ''}`} aria-label={picked ? `Убрать ${t.title}` : `Выбрать ${t.title}`} aria-pressed={picked} disabled={!picked && picks.length >= 10} onClick={togglePick}><Check size={15} strokeWidth={2.4} /></button>
              </div>
            })}
          </div>
          <footer className="onb-foot">
            <p className="onb-counter">Выбрано песен: {picks.length} из 10</p>
            <div className="onb-row"><button type="button" className="onb-btn" onClick={() => go(2)}>Назад</button><button type="button" className="onb-btn onb-btn-primary" disabled={!hasChoice} onClick={submitChoice}>{submitLabel}<ArrowRight size={16} strokeWidth={2} /></button></div>
          </footer></>}
        {(error || (canRetry && (step === 3 || (step === 4 && !pending)))) && <div className="onb-error" role="alert">{error || 'Профиль сохранён. Не удалось подобрать волну — повторите подбор.'}</div>}
        <div className="onb-bottom">{step !== 0 && <button type="button" className="onb-link onb-back-link" onClick={() => go(0)}><ArrowLeft size={14} strokeWidth={1.9} />К выбору способа</button>}
        <button type="button" className="onb-link onb-skip-link" onClick={() => onDone(null)}>Пропустить и начать слушать</button></div>
        </>}
      </div>
    </div>
  );
}
