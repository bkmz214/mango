import fs from 'node:fs'

const H = { 'User-Agent': 'musichub-setup' }
const rel = await (await fetch('https://api.github.com/repos/navidrome/navidrome/releases/latest', { headers: H })).json()
const all = (rel.assets || []).map(a => a.name)
const asset = (rel.assets || []).find(a => /windows.*(amd64|x86_64).*\.zip$/i.test(a.name))
if (!asset) {
  console.log('NO_ASSET ' + all.filter(n => /windows/i.test(n)).join(', ') + ' | ALL: ' + all.length)
  process.exit(1)
}
const r = await fetch(asset.browser_download_url, { headers: H })
if (!r.ok) { console.log('HTTP', r.status); process.exit(1) }
const buf = Buffer.from(await r.arrayBuffer())
fs.writeFileSync('musichub/navidrome.zip', buf)
console.log(JSON.stringify({ tag: rel.tag_name, asset: asset.name, bytes: buf.length }))
