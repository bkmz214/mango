import test from 'node:test'
import assert from 'node:assert/strict'
import net from 'node:net'
import { EventEmitter } from 'node:events'
import { updateDiscord } from './discord-presence.mjs'

const song = { clientId: '123456789012345678', title: 'Трек', artist: 'Артист', position: 30, duration: 160,
  cover: 'https://is1.mzstatic.com/image/thumb/a/b/600x600bb.jpg' }
function frame(op, obj) {
  const data = Buffer.from(JSON.stringify(obj))
  const header = Buffer.alloc(8)
  header.writeUInt32LE(op)
  header.writeUInt32LE(data.length, 4)
  return Buffer.concat([header, data])
}
const ready = frame(1, {cmd: 'DISPATCH', evt: 'READY'})
function setup(t) {
  const pipes = []
  t.mock.timers.enable({apis: ['Date','setTimeout'], now: 1700000000000})
  t.mock.method(net, 'createConnection', path => {
    const s = Object.assign(new EventEmitter(), { path, frames: [], destroy(){this.destroyed=true}, end(){this.ended=true},
      write(b){
        assert.equal(b.readUInt32LE(4), b.length-8)
        this.frames.push([b.readUInt32LE(), JSON.parse(b.subarray(8))])
        return true
      } })
    pipes.push(s)
    return s
  })
  t.after(() => updateDiscord(null))
  updateDiscord(song)
  pipes[0].emit('connect')
  return pipes
}

test('READY, split frames, ping and listening without buttons; pause clears', t => {
  const [s] = setup(t)
  assert.equal(s.path, '\\\\.\\pipe\\discord-ipc-0')
  assert.deepEqual(s.frames, [[0,{v:1,client_id:song.clientId}]])
  s.emit('data',ready.subarray(0,6))
  updateDiscord({...song,position:40})
  assert.equal(s.frames.length,1)
  s.emit('data',Buffer.concat([ready.subarray(6),frame(3,{id:1})]))
  const [op,msg] = s.frames[1]
  assert.equal(op,1)
  assert.equal(msg.cmd,'SET_ACTIVITY')
  assert.equal(msg.args.pid,process.pid)
  assert.deepEqual(msg.args.activity, {type:2,details:song.title,state:song.artist,assets:{large_image:song.cover},timestamps:{start:1699999960,end:1700000120}})
  assert.deepEqual(s.frames[2],[4,{id:1}])
  updateDiscord(null)
  assert.equal(s.frames.at(-1)[1].args.activity,null)
})

test('catalog Deezer cover reaches Discord and does not stick to the next track', t => {
  const [s] = setup(t)
  s.emit('data',ready)
  const cover = 'https://cdn-images.dzcdn.net/images/cover/abc/500x500.jpg'
  updateDiscord({...song,cover})
  assert.deepEqual(s.frames.at(-1)[1].args.activity.assets,{large_image:cover})
  updateDiscord({...song,title:'Next',cover:''})
  assert.equal(s.frames.at(-1)[1].args.activity.assets,undefined)
})


test('YouTube canonical maxres and hqdefault covers reach Discord', t => {
  const [s] = setup(t)
  s.emit('data', ready)
  for (const cover of ['https://i.ytimg.com/vi/LrbsXCxWQFw/maxresdefault.jpg', 'https://i9.ytimg.com/vi/LrbsXCxWQFw/hqdefault.jpg']) {
    updateDiscord({ ...song, cover })
    assert.deepEqual(s.frames.at(-1)[1].args.activity.assets, { large_image: cover })
  }
})

test('no local or private artwork; refresh extends 65s expiry', t => {
  const [s] = setup(t)
  s.emit('data',ready)
  t.mock.timers.tick(25000)
  for (const cover of ['file:///D:/x','http://127.0.0.1:4540/x','https://is1.mzstatic.com.fake/x',song.cover+'?token=x','https://u:p@i.ytimg.com/vi/a/b.jpg','https://is1.mzstatic.com:8080/image/thumb/a.jpg']) {
    updateDiscord({...song,cover})
    assert.equal(s.frames.at(-1)[1].args.activity.assets,undefined)
  }
  t.mock.timers.tick(64999)
  assert.ok(s.frames.at(-1)[1].args.activity)
  t.mock.timers.tick(1)
  assert.equal(s.frames.at(-1)[1].args.activity,null)
})

test('pipe failures reconnect; late READY after pause is ignored', t => {
  const pipes = setup(t)
  pipes[0].emit('error',new Error('offline'))
  assert.match(pipes[1].path,/ipc-1$/)
  pipes[1].emit('connect')
  pipes[1].emit('data',ready)
  pipes[1].emit('close')
  t.mock.timers.tick(10000)
  assert.equal(pipes.length,3)
  pipes[2].emit('connect')
  updateDiscord(null)
  pipes[2].emit('data',ready)
  t.mock.timers.tick(90000)
  assert.equal(pipes[2].frames.length,1)
  assert.equal(pipes.length,3)
})
