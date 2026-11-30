import fs from 'node:fs'
const f = 'web/src/mango/App2.tsx'
let s = fs.readFileSync(f, 'utf8')

// 1) download: опрос не должен жить после того, как хаб выкинул задачу (JOB_TTL 10 мин).
const oldDl = `      const jobId = await hubDownload(h)
      const timer = setInterval(async () => {
        const j = (await hubJobs()).find((x) => x.id === jobId)
        if (!j) return`
if (s.split(oldDl).length - 1 !== 1) throw new Error('download poll not found')
const newDl = `      const jobId = await hubDownload(h)
      // Пропуски считаем: хаб выкидывает задачи через 10 минут (JOB_TTL), и без
      // счётчика опрос крутился до конца сессии каждые 1.2 с.
      let miss = 0
      const timer = setInterval(async () => {
        const j = (await hubJobs()).find((x) => x.id === jobId)
        if (!j) { miss += 1; if (miss >= 5) clearInterval(timer); return }
        miss = 0`
s = s.replace(oldDl, newDl)

// 2) импорт из Яндекса: то же самое, но шаг 2.5 с.
const oldYm = `    const t = setInterval(async () => {
      const j: any = (await hubJobs()).find((x) => x.id === r.jobId)
      if (!j) return`
if (s.split(oldYm).length - 1 !== 1) throw new Error('ym poll not found')
const newYm = `    let miss = 0
    const t = setInterval(async () => {
      const j: any = (await hubJobs()).find((x) => x.id === r.jobId)
      // Задача пропала из /jobs — это не повод опрашивать вечно.
      if (!j) { miss += 1; if (miss >= 5) clearInterval(t); return }
      miss = 0`
s = s.replace(oldYm, newYm)

fs.writeFileSync(f, s)
console.log('ok')
