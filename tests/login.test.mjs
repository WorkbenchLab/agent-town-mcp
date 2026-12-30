import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { beginLogin, inviteFrom } from '../src/login.js'
import { site, front } from '../src/cloud/config.ts'
test('o retorno local exige o navegador que iniciou o fluxo e mantém a sessão fora da URL', async (t) => {
  const invite = randomUUID(),
    session = randomUUID(),
    link = site + '/#join=' + invite
  assert.equal(inviteFrom(front + '/#join=' + invite), invite)
  assert.throws(() => inviteFrom('https://example.org/#join=' + invite))
  let state, account
  const login = await beginLogin(
    link,
    (data) => (account = data),
    async (body) => {
      if (body.action === 'github') {
        state = 'mcp.' + body.port + '.' + randomUUID()
        return { state, url: 'https://github.com/login/oauth/authorize' }
      }
      assert.equal(body.state, state)
      return { session }
    },
  )
  t.after(login.stop)
  const r = await fetch(login.url, { redirect: 'manual' })
  const url = new URL('/callback?github=' + state + '&code=abc', login.url)
  assert.equal((await fetch(url, { redirect: 'manual' })).status, 403)
  const result = await fetch(url, {
    redirect: 'manual',
    headers: { cookie: r.headers.get('set-cookie').split(';')[0] },
  })
  assert.equal(result.headers.get('location'), link)
  assert.deepEqual(account, { session, invite, share: false })
})
