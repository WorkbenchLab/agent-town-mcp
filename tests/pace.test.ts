import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pacer, retrier } from '../src/pace.ts'
import { syncEvery } from '../src/cloud/config.ts'

const start = Date.parse('2026-12-30T15:00:00Z')
function folder(t: { after(fn: () => void): void }) {
  const dir = mkdtempSync(join(tmpdir(), 'town-pace-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}
test('várias sessões do mesmo computador dividem um envio por intervalo', (t) => {
  const dir = folder(t)
  let now = start
  const sessions = Array.from({ length: 10 }, () => pacer(dir, 'a', () => now))
  let sent = 0
  for (; now < start + 3600000; now += 15000) for (const s of sessions) sent += Number(s.claim())
  assert.equal(sent, 3600000 / syncEvery)
  assert.ok(readdirSync(dir).length <= 2)
  assert.ok(pacer(dir, 'b', () => now - 15000).claim(), 'outra conta tem o próprio intervalo')
})
test('processos de verdade, ao mesmo tempo, geram um só envio', async (t) => {
  const dir = folder(t)
  const url = 'file://' + resolve(import.meta.dirname, '../src/pace.ts')
  const code = `import(${JSON.stringify(url)}).then((m) => process.stdout.write(String(m.pacer(${JSON.stringify(dir)}, 'a', () => ${start}).claim())))`
  const results = await Promise.all(
    Array.from(
      { length: 8 },
      () =>
        new Promise<string>((ok, fail) => {
          const p = spawn(process.execPath, ['--input-type=module', '-e', code])
          let out = ''
          p.stdout.on('data', (d) => (out += d))
          p.on('error', fail)
          p.on('close', () => ok(out))
        }),
    ),
  )
  assert.deepEqual(results.sort(), [...Array(7).fill('false'), 'true'])
})
test('só envia de novo quando algo além do horário muda', (t) => {
  const dir = folder(t)
  const data = { asOf: start, tokens: 10, turns: 1, projects: 1, active: 1, bots: ['code'] }
  const one = pacer(dir, 'a'),
    other = pacer(dir, 'a')
  assert.ok(one.changed(data))
  one.sent(data)
  assert.equal(other.lastSync, start)
  assert.ok(!other.changed({ ...data, asOf: start + syncEvery }))
  assert.ok(other.changed({ ...data, tokens: 11 }))
  assert.ok(other.changed({ ...data, active: 0, bots: [] }))
  assert.ok(other.changed({ ...data, asOf: start + 86400000 }), 'o placar recomeça no dia seguinte')
})
test('registro local corrompido não impede o envio', (t) => {
  const dir = folder(t)
  const p = pacer(dir, 'a')
  p.sent({ asOf: start })
  writeFileSync(join(dir, readdirSync(dir)[0]), '{')
  assert.equal(p.lastSync, undefined)
  assert.ok(p.changed({ asOf: start }))
})
test('falhas espaçam as tentativas até o intervalo de envio e um sucesso zera a espera', () => {
  let now = start
  const retry = retrier(() => now)
  let tries = 0
  for (; now < start + 3600000; now += 15000)
    if (retry.ready()) {
      tries++
      retry.fail('Sala cheia')
    }
  assert.ok(tries <= 17, 'sem espera seriam 240 tentativas por hora')
  retry.ok()
  assert.ok(retry.ready())
  retry.fail('Falha de conexão.')
  now += 15000
  assert.ok(retry.ready())
})
test('sessão vencida para as tentativas, mas a queda da conexão não', () => {
  let now = start
  for (const [message, back] of [
    ['Sessão expirada. Entre novamente.', false],
    ['Sessão inválida ou expirada.', false],
    ['Sessão encerrada.', true],
  ] as const) {
    const retry = retrier(() => now)
    retry.fail(message)
    now += 86400000
    assert.equal(retry.ready(), back)
  }
})
