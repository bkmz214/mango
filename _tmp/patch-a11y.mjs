import fs from 'node:fs'
const f = 'web/src/mango/App2.tsx'
let s = fs.readFileSync(f, 'utf8')

// Space на сфокусированной кнопке должна нажимать её (нативное поведение),
// а не переключать плеер. Остальные горячие клавиши работают всегда.
const oldSpace = `        case 'Space': e.preventDefault(); setPlaying((v) => !v); return`
if (s.split(oldSpace).length - 1 !== 1) throw new Error('space case not found')
s = s.replace(oldSpace,
  `        case 'Space':\n` +
  `          // Нативный клик по сфокусированной кнопке важнее: иначе Space делал два дела сразу.\n` +
  `          if (el && el.closest && el.closest('button,[role="button"]')) return\n` +
  `          e.preventDefault(); setPlaying((v) => !v); return`)

// Строки треков — div с onClick: с клавиатуры недоступны. Даём роль, фокус и Enter/Space.
const helper = `  /** Строка трека — не кнопка, но с клавиатуры должна работать как кнопка. */\n  const rowKeys = (fn: () => void) => ({\n    role: 'button' as const,\n    tabIndex: 0,\n    onKeyDown: (e: React.KeyboardEvent) => {\n      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); fn() }\n    },\n  })\n\n`
const anchor = `  // --- shortcuts ---\n`
if (s.split(anchor).length - 1 !== 1) throw new Error('shortcuts anchor not found')
s = s.replace(anchor, helper + anchor)

const rows = [
  [`<div key={it.key} className="track" onClick={() => playItem(songVersions, i)}`,
   `<div key={it.key} className="track" {...rowKeys(() => playItem(songVersions, i))} onClick={() => playItem(songVersions, i)}`],
  [`<div key={it.key} className="track" onClick={() => playItem(queue, idx + 1 + i)}>`,
   `<div key={it.key} className="track" {...rowKeys(() => playItem(queue, idx + 1 + i))} onClick={() => playItem(queue, idx + 1 + i)}>`],
  [`<div key={'sim:' + s.artist + '|' + s.title} className="track" onClick={() => { if (ri >= 0) playItem(libItems, ri) }}`,
   `<div key={'sim:' + s.artist + '|' + s.title} className="track" {...rowKeys(() => { if (ri >= 0) playItem(libItems, ri) })} onClick={() => { if (ri >= 0) playItem(libItems, ri) }}`],
  [`<div key={it.key} className="track" onClick={() => playItem(libItems, i)}`,
   `<div key={it.key} className="track" {...rowKeys(() => playItem(libItems, i))} onClick={() => playItem(libItems, i)}`],
  [`<div key={s.id} className="track" onClick={() => playItem(likedList.map(songToItem), i)}>`,
   `<div key={s.id} className="track" {...rowKeys(() => playItem(likedList.map(songToItem), i))} onClick={() => playItem(likedList.map(songToItem), i)}>`],
]
for (const [a, b] of rows) {
  if (s.split(a).length - 1 !== 1) throw new Error('row not found: ' + a.slice(0, 50))
  s = s.replace(a, b)
}
fs.writeFileSync(f, s)
console.log('ok')
