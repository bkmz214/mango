import fs from 'node:fs'
const f = 'web/src/mango/tokens.css'
let s = fs.readFileSync(f, 'utf8')
const old = '.empty { padding: 60px 10px; text-align: center; color: var(--txt-3); }'
if (s.split(old).length - 1 !== 1) throw new Error('empty rule not found')
const neu = old + `

/* Сбой сети — не пустота. Полоса живёт там же, где пустой список, но выглядит
   как проблема с кнопкой, а не как «здесь ничего нет». */
.net-err {
  display: flex; align-items: center; gap: 12px; flex-wrap: wrap;
  margin: 14px 0 0; padding: 12px 14px;
  border: 1px solid rgba(255, 106, 106, .35); border-radius: 12px;
  background: rgba(255, 106, 106, .08); color: var(--txt);
  font-size: 13px; line-height: 1.4;
}
.net-err span { flex: 1 1 220px; min-width: 0; }
.net-err .btn { flex: 0 0 auto; }`
s = s.replace(old, neu)
fs.writeFileSync(f, s)
console.log('ok')
