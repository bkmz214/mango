import net from 'node:net'

let pipe, retry, expiry, handshake, clientId, activity
let ready = false, nonce = 0

// Только публичные пути обложек, без параметров, локальных прокси и учётных данных.
function publicCover(value) {
  if (typeof value !== 'string' || value.length > 512 || !/^https:\/\/[\w.-]+\/[\w./-]+$/.test(value)) return false
  if (value.includes('/../') || value.includes('/./')) return false
  return /^https:\/\/(?:is\d+(-ssl)?\.mzstatic\.com\/image\/thumb\/|avatars\.yandex\.net\/get-music-content\/|i\d*\.ytimg\.com\/vi\/|i\.scdn\.co\/image\/|(?:e-cdns|cdn)-images\.dzcdn\.net\/images\/cover\/|i\d+\.sndcdn\.com\/artworks-)/.test(value)
}

function send(op, payload) {
  const body = Buffer.from(JSON.stringify(payload))
  const header = Buffer.alloc(8)
  header.writeUInt32LE(op)
  header.writeUInt32LE(body.length, 4)
  pipe.write(Buffer.concat([header, body]))
}

function publish() {
  send(1, { cmd: 'SET_ACTIVITY', args: { pid: process.pid, activity }, nonce: String(++nonce) })
}

function connect(index = 0) {
  retry = undefined
  if (!activity || pipe) return
  const reconnect = () => { retry = setTimeout(connect, 5000).unref() }
  try { pipe = net.createConnection(`\\\\.\\pipe\\discord-ipc-${index}`) }
  catch { return reconnect() }
  const socket = pipe
  let pending = Buffer.alloc(0)
  function lost() {
    if (pipe !== socket) return
    clearTimeout(handshake)
    pipe = undefined
    socket.destroy()
    const scan = !ready && index < 9
    ready = false
    if (scan) connect(index + 1)
    else reconnect()
  }
  handshake = setTimeout(lost, 4000).unref()
  socket.on('error', lost).once('close', lost)
  socket.once('connect', () => {
    if (pipe === socket) send(0, { v: 1, client_id: clientId })
  })
  socket.on('data', chunk => {
    if (pipe !== socket) return
    pending = Buffer.concat([pending, chunk])
    while (pending.length >= 8) {
      const op = pending.readUInt32LE(), size = pending.readUInt32LE(4)
      if (size > 65536 || op === 2) return lost()
      if (pending.length < 8 + size) return
      let msg
      try { msg = JSON.parse(pending.subarray(8, 8 + size)) }
      catch { return lost() }
      pending = pending.subarray(8 + size)
      if (op === 3) send(4, msg)
      if (op === 1 && msg?.evt === 'ERROR') return lost()
      if (op === 1 && msg?.evt === 'READY' && !ready) {
        clearTimeout(handshake)
        ready = true
        publish()
      }
    }
  })
}

function clear() {
  clearTimeout(expiry)
  clearTimeout(handshake)
  clearTimeout(retry)
  retry = undefined
  activity = null
  const socket = pipe
  if (ready) publish()
  pipe = undefined
  if (ready) socket.end()
  else socket?.destroy()
  ready = false
}

export function updateDiscord(data) {
  if (!data || typeof data.clientId !== 'string' || !/^\d{17,20}$/.test(data.clientId) ||
      typeof data.title !== 'string' || !data.title.trim()) return clear()
  if (clientId !== data.clientId) clear()
  clientId = data.clientId
  activity = { type: 2, details: data.title.trim().slice(0,128) }
  if (typeof data.artist === 'string' && data.artist.trim()) activity.state = data.artist.trim().slice(0,128)
  if (publicCover(data.cover)) activity.assets = { large_image: data.cover }
  const { duration, position } = data
  if (Number.isFinite(duration) && duration > 0 && Number.isFinite(position)) {
    const start = Math.floor(Date.now()/1000 - Math.max(0, Math.min(position, duration)))
    activity.timestamps = { start, end: start + Math.ceil(duration) }
  }
  clearTimeout(expiry)
  expiry = setTimeout(clear, 65000).unref()
  if (ready) publish()
  else if (!retry) connect()
}
