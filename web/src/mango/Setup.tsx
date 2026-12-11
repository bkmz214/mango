import { useCallback, useEffect, useMemo, useState } from 'react'
import './setup.css'
import { hubSetupConfig, hubSetupSave, hubHardware, type SetupConfig, type HardwareReport } from '../api'
import './hardware.css'
import HardwareCard from './HardwareCard'
import { hubSeedStart, hubSeedState, hubRuntime, hubRuntimeFetch, type SeedState, type RuntimeState } from '../api'

/**
 * Мастер первого запуска. Показывается, пока /config отдаёт непустой `missing`.
 * Пишет data/config.json через POST /config: сервер проверяет поля атомарно
 * (нет каталога — файл не трогается) и сразу проверяет связь с Navidrome.
 *
 * Только переменные из tokens.css. Все классы с префиксом .setup-.
 */

type Field = {
  key: string
  section: 'navidrome' | 'paths'
  label: string
  hint: string
  placeholder?: string
  secret?: boolean
  dir?: boolean
  /** Показывать только если хабу этого не хватает: обычно такие пути уже есть. */
  onlyIfMissing?: boolean
}

const FIELDS: Field[] = [
  {
    key: 'library', section: 'paths', dir: true,
    label: 'Папка с музыкой',
    // Когда папка по умолчанию уже создана, но пуста, «можно оставить как есть»
    // вводит в заблуждение: человеку нужно указать, где у него лежит музыка.
    hint: 'Сюда складывается скачанное, отсюда читает Navidrome. Если музыка уже есть в другом месте — укажи её папку.',
    placeholder: 'C:\\Users\\Имя\\Music\\MangoLibrary',
  },
  // Пароль Navidrome генерируется при первом старте (lib.rs, ensure_navidrome_toml)
  // и передаётся серверу через ND_DEVAUTOCREATEADMINPASSWORD. Спрашивать его
  // у человека незачем: он ничего не выигрывает, введя свой.
  {
    key: 'password', section: 'navidrome', secret: true, onlyIfMissing: true,
    label: 'Пароль Navidrome',
    hint: 'Нужен только если пароль задан вручную в data/config.json.',
  },
  // ffmpeg и Python едут в bin/ вместе с приложением (tools/fetch-runtime.mjs).
  // Спрашивать их у человека незачем: поле появляется только если хабу их
  // действительно не хватает, и тогда это аварийный случай, а не обычный путь.
  {
    key: 'ffmpeg', section: 'paths', onlyIfMissing: true,
    label: 'ffmpeg',
    hint: 'Не нашёлся в комплекте. Укажи путь к ffmpeg.exe — или запусти node tools/fetch-runtime.mjs.',
    placeholder: 'C:\\ffmpeg\\bin\\ffmpeg.exe',
  },
  {
    key: 'python', section: 'paths', onlyIfMissing: true,
    label: 'Python',
    hint: 'Не нашёлся в комплекте. Укажи python.exe, где установлен yt-dlp.',
    placeholder: 'C:\\Python313\\python.exe',
  },
]

const MISSING_LABEL: Record<string, string> = {
  'navidrome.password': 'пароль Navidrome',
  'paths.ffmpeg': 'ffmpeg',
  'paths.python': 'Python',
  'paths.library': 'папка с музыкой',
  'paths.libraryEmpty': 'папка с музыкой (текущая пустая)',
}

type Props = { onDone: () => void }

/** Минуты по-человечески: «~13 мин», «~1 ч 40 мин». */
function fmtMin(min: number): string {
  if (min < 1) return 'меньше минуты'
  if (min < 60) return '~' + Math.round(min) + ' мин'
  const h = Math.floor(min / 60)
  const m = Math.round(min % 60)
  return '~' + h + ' ч' + (m ? ' ' + m + ' мин' : '')
}

/**
 * Сколько ждать. Считаем по факту, а не по паспорту железа: на слабом CPU
 * выходит втрое медленнее, и обещание «минуты» видно через десять минут
 * пустого экрана.
 */
function seedEta(seed: SeedState, hw: HardwareReport | null): string {
  const left = Math.max(0, (seed.total || 0) - (seed.embedded || 0))
  if (!left) return ''
  const rate = seed.ratePerMin || 0
  if (rate > 0.2) return 'осталось ' + fmtMin(left / rate)
  // Своего темпа ещё нет — берём оценку по железу, её же показывает мастер.
  const perTrack = hw?.recommendation?.catalogPerTrackSec || 0
  if (!perTrack) return ''
  return 'это ' + fmtMin((left * perTrack) / 60)
}

export default function Setup({ onDone }: Props) {
  const [cfg, setCfg] = useState<SetupConfig | null>(null)
  const [form, setForm] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [badField, setBadField] = useState('')
  const [note, setNote] = useState('')
  const [hw, setHw] = useState<HardwareReport | null>(null)
  // Засев каталога: на пустом каталоге первый запуск без него даёт 150 треков
  // и волну из «того же самого». Спрашиваем состояние и, если ещё не начат, стартуем.
  const [seed, setSeed] = useState<SeedState | null>(null)
  // Комплект ffmpeg/Python: обычно всё уже стоит, и карточки не видно.
  const [rt, setRt] = useState<RuntimeState | null>(null)

  // Железо спрашиваем параллельно с конфигом: отдельный эндпоинт, и на старом
  // хабе его может не быть — тогда карточки просто не будет.
  useEffect(() => { hubHardware().then(setHw).catch(() => {}) }, [])

  // Что с комплектом. Если хабу чего-то не хватает и качать есть что —
  // показываем это прямо в мастере, а не заставляем искать в настройках.
  useEffect(() => {
    let alive = true
    let timer = 0
    const tick = async () => {
      const st = await hubRuntime()
      if (!alive) return
      setRt(st)
      if (st?.running) timer = window.setTimeout(tick, 1500)
    }
    void tick()
    return () => { alive = false; if (timer) window.clearTimeout(timer) }
  }, [])

  useEffect(() => {
    let alive = true
    let timer = 0
    const tick = async () => {
      const st = await hubSeedState()
      if (!alive) return
      if (st) {
        setSeed(st)
        // Начинаем сами, только если хаб ещё ничего не делал: повторный запуск
        // поверх готового засева заливал бы каталог заново.
        // Только когда каталог почти пуст: st.needed считает хаб.
        if (st.needed && !st.running && !st.done && !st.startedAt) void hubSeedStart()
        if (st.running) timer = window.setTimeout(tick, 2000)
      }
    }
    void tick()
    return () => { alive = false; if (timer) window.clearTimeout(timer) }
  }, [])

  useEffect(() => {
    hubSetupConfig().then((c) => {
      if (!c) { setError('Hub не отвечает — проверь, что сервис запущен'); return }
      setCfg(c)
      // Пути уже найдены автопоиском — показываем их, чтобы не вбивать руками.
      // Пароль намеренно пустой: пустое поле = «не менять», а не «стереть».
      setForm({
        library: c.paths?.library || c.library || '',
        password: '',
        ffmpeg: c.paths?.ffmpeg || '',
        python: c.paths?.python || '',
      })
    }).catch(() => setError('Hub не отвечает — проверь, что сервис запущен'))
  }, [])

  const missing = useMemo(() => cfg?.missing ?? [], [cfg])
  // Обычно видно два поля: папка и пароль. Пути к ffmpeg/Python появляются
  // только если хабу их не хватает — иначе это шум, который ничего не решает.
  const fields = useMemo(
    () => FIELDS.filter((f) => !f.onlyIfMissing || missing.includes(f.section + '.' + f.key)),
    [missing],
  )
  // Пароля нет вовсе — значит поле обязательное. Если он уже сохранён, пустое
  // поле значит «не менять» (иначе «сохранить» без ввода стёрло бы рабочее).
  const needsPassword = missing.includes('navidrome.password')

  // Выйти из мастера можно, если не хватает только необязательного.
  //
  // ffmpeg и Python нужны, чтобы СКАЧИВАТЬ и конвертировать; слушать уже
  // имеющуюся библиотеку без них можно. Раньше выхода не было вовсе: save()
  // упирался в `return` с текстом «осталось заполнить», других кнопок на
  // экране нет, а поле требует реального файла — человек оказывался заперт на
  // экране навсегда, даже если ffmpeg ему не нужен.
  const softOnly = missing.length > 0 && missing.every((m) => m === 'paths.ffmpeg' || m === 'paths.python')

  const patch = useCallback(() => {
    const out: Record<string, Record<string, string>> = {}
    for (const f of FIELDS) {
      const v = String(form[f.key] ?? '').trim()
      // Пустой пароль не отправляем: иначе «сохранить» без ввода сотрёт рабочий.
      if (f.secret && !v) continue
      // Пустые пути отправляем: это осознанное «искать автоматически».
      if (!out[f.section]) out[f.section] = {}
      out[f.section][f.key] = v
    }
    return out
  }, [form])

  /** Системный диалог выбора папки. В браузере его нет — там просто ничего не делаем. */
  const browseFolder = useCallback(async (field: Field) => {
    const invoke = (window as any).__TAURI__?.core?.invoke
    if (!invoke) return
    try {
      const picked = await invoke('pick_folder', { title: 'Где хранить музыку' })
      if (picked) setForm((s) => ({ ...s, [field.key]: picked }))
    } catch {
      // отмена в диалоге и недоступный диалог не должны ломать мастер
    }
  }, [])

  const save = useCallback(async () => {
    // Без пароля Navidrome не подключится, и «Сохранить» молча ничего не даст.
    if (needsPassword && !String(form.password || '').trim()) {
      setError('Впиши пароль Navidrome — без него библиотека останется пустой')
      setBadField('navidrome.password')
      return
    }
    setBusy(true)
    setError('')
    setBadField('')
    setNote('')
    const res = await hubSetupSave(patch())
    setBusy(false)
    if (!res.ok) {
      setError(res.error || 'не удалось сохранить')
      setBadField(res.field || '')
      return
    }
    const left = res.missing ?? []
    const hints = res.suggest ?? []
    if (left.length) {
      setCfg((c) => (c ? { ...c, missing: left, suggest: hints } : c))
      setError('осталось заполнить: ' + left.map((m) => MISSING_LABEL[m] || m).join(', '))
      return
    }
    // suggest блокером не считается: у нового человека музыки ещё нет — он её
    // будет скачивать. Запирать его на этом экране нельзя.
    setNote(res.navidrome?.ok ? 'Navidrome на связи — готово' : 'Настройки сохранены, но Navidrome не ответил')
    // Даём увидеть результат перед закрытием.
    setTimeout(onDone, res.navidrome?.ok ? 600 : 1400)
  }, [patch, onDone])

  return (
    <div className="setup">
      <div className="setup-panel">
        <div>
          <div className="setup-kicker">Первый запуск</div>
          <div className="setup-title">Настроим Mango</div>
          <div className="setup-sub">
            Пара полей — и приложение заработает. Всё пишется в <code>data/config.json</code>,
            ничего не уходит наружу.
          </div>
        </div>

        {hw && <HardwareCard hw={hw} />}

        {rt && (rt.running || rt.plan.length > 0 || !!rt.error) && (
          <div className="setup-seed">
            <div className="setup-seed-title">Встроенные программы</div>
            <div className="setup-seed-sub">
              {rt.running
                ? (rt.log[rt.log.length - 1] || 'Скачиваю…')
                : rt.error
                  ? rt.error
                  : rt.done
                    ? 'Готово: ffmpeg и Python на месте'
                    : 'В комплекте нет ' + rt.plan.join(', ') + ' — могу скачать сам'}
            </div>
            {!rt.running && !rt.done && rt.plan.length > 0 && (
              <button className="btn" onClick={async () => { await hubRuntimeFetch(); setRt(await hubRuntime()) }}>
                Скачать ({rt.plan.join(', ')})
              </button>
            )}
          </div>
        )}

        {seed && (seed.running || seed.startedAt > 0 || seed.error) && (
          <div className="setup-seed">
            <div className="setup-seed-title">
              {seed.usable && seed.running ? 'Каталог готов, добираю глубину' : 'Наполняю каталог'}
            </div>
            <div className="setup-seed-sub">
              {seed.done
                ? (seed.error ? seed.error : 'Готово: ' + seed.added + ' треков, векторов ' + seed.embedded)
                : seed.usable
                  ? 'Волну уже можно строить: ' + seed.added + ' треков. Остальное добираю в фоне.'
                  : (seed.phase === 'embed' || seed.phase === 'more')
                    ? 'Считаю векторы: ' + seed.embedded + ' из ' + seed.total
                      + (seedEta(seed, hw) ? ' — ' + seedEta(seed, hw) : '')
                    : 'Ищу треки по жанрам: +' + seed.added + (seed.total ? ' из ' + seed.total : '')}
            </div>
            {seed.running && <div className="setup-seed-bar"><i style={{ width: (seed.total ? Math.min(100, ((seed.phase === 'embed' || seed.phase === 'more') ? seed.embedded : seed.added) / Math.max(1, seed.total) * 100) : 8) + '%' }} /></div>}
            {seed.running && !seed.usable && (
              // Первый запуск длинный, но не блокирующий: поля можно заполнить
              // и сохранить, пока считаются векторы.
              <div className="setup-seed-note">
                Можно заполнить поля ниже и сохранить, не дожидаясь. Закроешь окно —
                засев продолжится при следующем запуске.
              </div>
            )}
          </div>
        )}

        {missing.length > 0 && (
          <div className="setup-todo">
            <span className="setup-todo-label">Не хватает</span>
            {missing.map((m) => (
              <span key={m} className={'setup-chip' + (badField === m ? ' bad' : '')}>
                {MISSING_LABEL[m] || m}
              </span>
            ))}
          </div>
        )}

        <div className="setup-fields">
          {fields.map((f) => {
            const id = 'setup-' + f.key
            const bad = badField === f.section + '.' + f.key
            return (
              <label key={f.key} className="setup-field" htmlFor={id}>
                <span className="setup-label">
                  {f.label}
                  {f.secret && needsPassword && <span className="setup-req" aria-hidden="true">*</span>}
                </span>
                <div className="setup-row">
                  <input
                    id={id}
                    className={'setup-input' + (bad ? ' bad' : '')}
                    type={f.secret ? 'password' : 'text'}
                    spellCheck={false}
                    autoComplete="off"
                    value={form[f.key] ?? ''}
                    placeholder={f.placeholder}
                    onChange={(e) => setForm((s) => ({ ...s, [f.key]: e.target.value }))}
                  />
                  {f.dir && (
                    <button
                      type="button"
                      className="setup-browse"
                      onClick={() => browseFolder(f)}
                      title="Выбрать папку"
                    >
                      Обзор…
                    </button>
                  )}
                </div>
                <span className="setup-hint">{f.hint}</span>
              </label>
            )
          })}
        </div>

        {error && <div className="setup-msg bad">{error}</div>}
        {note && <div className="setup-msg ok">{note}</div>}

        <div className="setup-foot">
          <button className="setup-btn" onClick={save} disabled={busy || (needsPassword && !String(form.password || '').trim())}>
            {busy ? 'Проверяю…' : 'Сохранить и проверить'}
          </button>
          {softOnly && (
            <button className="setup-btn setup-skip" onClick={onDone} disabled={busy}>
              Продолжить без {missing.map((m) => MISSING_LABEL[m] || m).join(' и ')}
            </button>
          )}
          <span className="setup-foot-note">Пустое поле = поискать автоматически</span>
        </div>
      </div>
    </div>
  )
}
