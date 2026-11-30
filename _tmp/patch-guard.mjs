import fs from 'node:fs'
const f = 'web/src/mango/App2.tsx'
let s = fs.readFileSync(f, 'utf8')
const old = `                <button className="big-btn hi" onClick={async () => {
                  const r = await hubSearchYT(current.artist + ' ' + current.title)
                  const v = r.find((x) => String(x.id).startsWith('yt:'))
                  if (!v) { setNote('Клип не найден'); return }
                  const vid = String(v.id).slice(3)
                  setVideoId(vid)
                  setVideoThumb('https://i.ytimg.com/vi/' + vid + '/hqdefault.jpg')
                }}>`
if (s.split(old).length - 1 !== 1) throw new Error('clip button not found')
const neu = `                <button className="big-btn hi" onClick={async () => {
                  // Поиск клипа больше не глотает сбой: без try ошибка хаба
                  // всплывала необработанным отказом и кнопка молчала.
                  let r: HubMedia[] = []
                  try { r = await hubSearchYT(current.artist + ' ' + current.title) }
                  catch (e: any) { setNote(String((e && e.message) || e)); return }
                  const v = r.find((x) => String(x.id).startsWith('yt:'))
                  if (!v) { setNote('Клип не найден'); return }
                  const vid = String(v.id).slice(3)
                  setVideoId(vid)
                  setVideoThumb('https://i.ytimg.com/vi/' + vid + '/hqdefault.jpg')
                }}>`
s = s.replace(old, neu)
fs.writeFileSync(f, s)
console.log('ok')
