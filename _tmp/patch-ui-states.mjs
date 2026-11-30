import fs from 'node:fs'

const file = 'web/src/mango/App2.tsx'
let s = fs.readFileSync(file, 'utf8')
const before = s.length

const must = (needle, count = 1) => {
  const n = s.split(needle).length - 1
  if (n !== count) throw new Error(`expected ${count} of ${JSON.stringify(needle.slice(0, 60))}, got ${n}`)
}

// 1) Состояния поиска: ищем / пусто / сбой — три разных, а не один пустой список.
const resState = "  const [results, setResults] = useState<HubMedia[]>([])\n"
must(resState)
s = s.replace(resState, resState +
  "  // Поиск знает, идёт ли он, был ли он вообще и чем кончился. Без этого сбой\n" +
  "  // хаба и «ничего не нашлось» выглядели на экране одинаково.\n" +
  "  const [searchBusy, setSearchBusy] = useState(false)\n" +
  "  const [searchErr, setSearchErr] = useState('')\n" +
  "  const [searched, setSearched] = useState(false)\n")

// 2) Полоса сбоя волны под панелью настроек.
const barIcon = '                <button className="wave-bar-icon" data-tip="Большой экран" aria-label="Открыть большой экран" onClick={() => setBig(true)}>\n                  <Maximize2 size={18} strokeWidth={STROKE} />\n                </button>\n              </div>\n'
must(barIcon)
s = s.replace(barIcon, barIcon +
  '\n              {/* Сбой хаба — не конец волны: говорим прямо и даём кнопку повтора. */}\n' +
  '              {!!waveError && (\n' +
  '                <div className="net-err" role="alert">\n' +
  '                  <span>{waveError}</span>\n' +
  '                  <button className="btn" onClick={() => startWave()}>Повторить</button>\n' +
  '                </div>\n' +
  '              )}\n')

// 3) Результаты поиска: три состояния.
const emptyLine = '              {!results.length && <div className="empty">Введи название и нажми Enter</div>}\n'
must(emptyLine)
s = s.replace(emptyLine,
  '              {searchBusy && !results.length && <div className="empty">Ищу…</div>}\n' +
  '              {!!searchErr && (\n' +
  '                <div className="net-err" role="alert">\n' +
  '                  <span>{searchErr}</span>\n' +
  '                  <button className="btn" onClick={() => runSearch()}>Повторить</button>\n' +
  '                </div>\n' +
  '              )}\n' +
  '              {!searchBusy && !searchErr && !results.length && (\n' +
  '                <div className="empty">{searched ? \'Ничего не нашлось — попробуй короче или латиницей\' : \'Введи название и нажми Enter\'}</div>\n' +
  '              )}\n')

if (s.length <= before) throw new Error('file did not grow')
fs.writeFileSync(file, s)
console.log('ok', before, '->', s.length)
