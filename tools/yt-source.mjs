export function parseSource(input, scope = 'video') {
  const invalid = () => { throw new Error('Вставьте публичную ссылку YouTube или YouTube Music') }
  let url
  try { url = new URL(input) } catch { invalid() }
  const {hostname, pathname, searchParams} = url
  if (url.protocol !== 'https:' || url.port || url.username || url.password ||
    !['www.youtube.com','youtube.com','music.youtube.com','m.youtube.com','youtu.be'].includes(hostname)) invalid()
  const videoId = hostname === 'youtu.be' ? pathname.slice(1) : pathname === '/watch' ? searchParams.get('v') : pathname.match(/^\/shorts\/([^/]+)\/?$/)?.[1]
  const listId = searchParams.get('list')
  if (listId && !/^[\w-]{2,128}$/.test(listId)) invalid()
  if (pathname === '/playlist' && hostname !== 'youtu.be' && listId) return {listId, ambiguous:false}
  if (!videoId || !/^[\w-]{11}$/.test(videoId)) invalid()
  return scope === 'playlist' && listId ? {listId, ambiguous:true} : {videoId, ambiguous:!!listId}
}

export function rows(text, duration = Infinity) {
  if (typeof text !== 'string' || Buffer.byteLength(text)>65536) throw new Error('Предел текста — 64 КБ')
  const lines = text.split(/\r?\n/).map(s=>s.trim()).filter(Boolean)
  if (lines.length>500) throw new Error('За один раз можно разобрать до 500 строк')
  let last = -1
  return lines.map((line,index)=>{
    const clean = line.replace(/^\d+[.)]\s+/, '')
    const time = clean.match(/^\[?(\d{1,3}):(\d\d)(?::(\d\d))?\]?\s*[-–—|]?\s*/)
    const label = clean.slice(time?.[0].length ?? 0).trim()
    if (!time) return {index,label}
    const [,a,b,c] = time
    const seconds = c ? +a*3600 + +b*60 + +c : +a*60 + +b
    if (+b>=60 || +c>=60 || seconds<=last || seconds>=duration || !label) return {index,label:label || line,issue:'Проверьте таймкод'}
    last = seconds
    return {index,label,seconds}
  })
}
