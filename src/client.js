import WebSocket from 'ws'
import { site, roomSocket } from './cloud/config.ts'
export function client(key, endpoint = roomSocket) {
  let socket,
    opening,
    seq = 0,
    state,
    pulse,
    alive = true
  const pending = new Map()
  function connect() {
    if (socket?.readyState === 1) return
    if (opening) return opening
    opening = new Promise((ok, fail) => {
      const ws = (socket = new WebSocket(endpoint, {
        origin: site,
        handshakeTimeout: 12000,
        maxPayload: 1048576,
      }))
      ws.once('open', () => {
        alive = true
        pulse = setInterval(() => {
          if (!alive) return ws.terminate()
          alive = false
          ws.send('ping')
        }, 25000)
        ok()
      })
      ws.on('error', () => {
        fail(Error('Falha de conexão.'))
        ws.terminate()
      })
      ws.on('message', (raw) => {
        alive = true
        if (raw.toString() === 'pong') return
        const { reply, state: next } = JSON.parse(raw)
        if (!next.error) state = next
        const call = pending.get(reply)
        if (call) {
          pending.delete(reply)
          clearTimeout(call.timer)
          next.error ? call.fail(Error(next.error)) : call.ok(next)
        }
      })
      ws.on('close', () => {
        if (socket !== ws) return
        clearInterval(pulse)
        opening = null
        socket = null
        state = null
        for (const p of pending.values()) {
          clearTimeout(p.timer)
          p.fail(Error('Sessão encerrada.'))
        }
        pending.clear()
      })
    })
    return opening
  }
  async function send(body = {}) {
    await connect()
    return new Promise((ok, fail) => {
      const id = ++seq
      const timer = setTimeout(() => {
        pending.delete(id)
        fail(Error('Sala sem resposta.'))
        socket?.terminate()
      }, 15000)
      pending.set(id, { ok, fail, timer })
      socket.send(JSON.stringify({ id, body: { ...body, key } }))
    })
  }
  return {
    send,
    close: () => socket?.close(),
    get state() {
      return state
    },
  }
}
