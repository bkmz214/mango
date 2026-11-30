import fs from 'node:fs'
const f = 'web/src/mango/App2.tsx'
let s = fs.readFileSync(f, 'utf8')
const old = `      if (el && el.closest && el.closest('button')) return`
if (s.split(old).length - 1 !== 1) throw new Error('keyboard guard not found')
// Chromium фокусирует кнопку на mousedown, поэтому после первого клика Space
// перестаёт ставить паузу и заново «нажимает» ту же кнопку.
const neu = `      // Кнопки исключать нельзя: Chromium фокусирует их на mousedown, и после
      // любого клика Space/←/→/N/P/M переставали работать, а Space заново
      // нажимал последнюю кнопку вместо паузы.
      if (el && el.closest && el.closest('input,textarea,[contenteditable],[role="menu"],[role="textbox"]')) return`
s = s.replace(old, neu)
fs.writeFileSync(f, s)
console.log('ok')
