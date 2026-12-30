import { createServer } from 'node:http'
import { randomUUID } from 'node:crypto'
import { site, front, localAddress, localOrigin } from './cloud/config.ts'

export function inviteFrom(input) {
  const url = new URL(input)
  if (![site, front].includes(url.origin)) throw Error('Convite inválido.')
  const invite = new URLSearchParams(url.hash.slice(1)).get('join')
  if (!/^[0-9a-f-]{36}$/.test(invite || '')) throw Error('Convite inválido.')
  return invite
}
async function auth(data) {
  const r = await fetch(site + '/auth', {
    method: 'POST',
    redirect: 'error',
    headers: { Origin: site, 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
    signal: AbortSignal.timeout(15000),
  })
  if (!r.ok) throw Error('Entre novamente com um convite válido.')
  return r.json()
}
// O navegador retorna apenas ao processo que iniciou o login. A sessão nunca passa pelo modelo.
export async function beginLogin(link, onSuccess, request = auth) {
  const invite = inviteFrom(link)
  const nonce = randomUUID(),
    cookie = randomUUID()
  let origin,
    flow,
    used = false
  const server = createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'")
    res.setHeader('Content-Type', 'text/plain; charset=utf-8')
    const fail = () => res.writeHead(403).end('Login inválido ou vencido. Peça outro link ao MCP.')
    if (!flow || used || req.method !== 'GET' || req.headers.host !== new URL(origin).host)
      return fail()
    const url = new URL(req.url, origin)
    if (url.pathname === '/start/' + nonce) {
      res
        .writeHead(302, {
          'Set-Cookie':
            'town_' +
            nonce +
            '=' +
            cookie +
            '; HttpOnly; SameSite=Lax; Max-Age=300; Path=/callback',
          Location: flow.url,
        })
        .end()
      return
    }
    const state = url.searchParams.get('github'),
      code = url.searchParams.get('code')
    if (
      url.pathname !== '/callback' ||
      state !== flow.state ||
      !code ||
      !req.headers.cookie?.split('; ').includes('town_' + nonce + '=' + cookie)
    )
      return fail()
    used = true
    try {
      const { session } = await request({ action: 'exchange', invite, state, code })
      await onSuccess({ session, invite, share: false })
      res.writeHead(303, { Location: site + '/#join=' + invite }).end()
    } catch {
      fail()
    } finally {
      stop()
    }
  })
  await new Promise((resolve, reject) =>
    server.once('error', reject).listen(0, localAddress, resolve),
  )
  const port = server.address().port
  origin = localOrigin(port)
  const stop = () => {
    clearTimeout(timer)
    server.close()
  }
  const timer = setTimeout(stop, 300000)
  try {
    flow = await request({ action: 'github', port, invite })
  } catch (e) {
    stop()
    throw e
  }
  return { url: origin + '/start/' + nonce, stop }
}
