import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, appendFileSync, copyFileSync, mkdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { usageReader } from '../src/usage.ts'

test('saldo diário, linha parcial, repetição, arquivo duplicado e privacidade', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'agent-town-'))
  const old = process.env.CODEX_HOME
  process.env.CODEX_HOME = root
  t.after(() => {
    rmSync(root, { recursive: true, force: true })
    if (old === undefined) delete process.env.CODEX_HOME
    else process.env.CODEX_HOME = old
  })
  mkdirSync(join(root, 'sessions'))
  mkdirSync(join(root, 'archived_sessions'))
  const file = join(root, 'sessions', 'a.jsonl')
  const midnight = new Date().setHours(0, 0, 0, 0)
  function record(payload: object, delta = 0, type = 'event_msg') {
    return (
      JSON.stringify({ timestamp: new Date(midnight + delta).toISOString(), type, payload }) + '\n'
    )
  }
  const count = (v: number, delta = 0) =>
    record(
      {
        type: 'token_count',
        info: {
          total_token_usage: {
            input_tokens: v * 9,
            output_tokens: v,
            cached_input_tokens: v * 6,
            total_tokens: v * 10,
          },
        },
      },
      delta,
    )
  const turn = record({ type: 'task_complete', turn_id: 'one', last_agent_message: 'PRIVATE' })
  appendFileSync(
    file,
    record({ id: 'a', cwd: '/home/PRIVATE/project' }, -2, 'session_meta') +
      count(100, -1) +
      count(104) +
      turn +
      turn +
      count(108).slice(0, -1),
  )
  const read = usageReader()
  const now = midnight + 5000
  const first = await read(now)
  assert.equal(first.tokens, 40)
  assert.equal(first.turns, 1)
  assert.equal(first.cached, 24)
  assert.deepEqual(await read(now), first)
  appendFileSync(file, '\n')
  copyFileSync(file, join(root, 'archived_sessions', 'a.jsonl'))
  const second = await read(now)
  assert.equal(second.sessions, 1)
  assert.equal(second.tokens, 80)
  assert.ok(!JSON.stringify(second).includes('PRIVATE'))
})

test('rateio por intervalo com clones, worktree, mudança de turno e saldo sem Git', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'usage-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  mkdirSync(join(root, 'sessions'))
  for (const [dir, name] of [
    ['first', 'alpha'],
    ['clone', 'alpha'],
    ['second', 'beta'],
  ]) {
    const git = join(root, dir, '.git')
    mkdirSync(git, { recursive: true })
    appendFileSync(
      join(git, 'config'),
      '[remote "origin"]\n url = git@github.com:Org/' + name + '.git\n',
    )
  }
  mkdirSync(join(root, 'branch'))
  mkdirSync(join(root, 'first', '.git', 'worktrees', 'branch'), { recursive: true })
  appendFileSync(join(root, 'branch', '.git'), 'gitdir: ../first/.git/worktrees/branch')
  appendFileSync(join(root, 'first', '.git', 'worktrees', 'branch', 'commondir'), '../..')
  const now = Date.now()
  const file = join(root, 'sessions', 'events.jsonl')
  function log(payload: object, type = 'event_msg') {
    appendFileSync(
      file,
      JSON.stringify({ timestamp: new Date(now).toISOString(), type, payload }) + '\n',
    )
  }
  const usage = (v: number) =>
    log({
      type: 'token_count',
      info: { total_token_usage: { input_tokens: v, output_tokens: 0, total_tokens: v } },
    })
  function exec(cmd: string) {
    log({
      type: 'item_completed',
      item: {
        type: 'CommandExecution',
        cwd: 'file://' + root,
        command: ['/bin/zsh', '-lc', cmd],
        aggregated_output: 'second/data',
      },
    })
  }
  log({ id: 'local', cwd: root }, 'session_meta')
  log({ type: 'task_started', turn_id: '1' })
  exec(
    'export A=$PWD/first B=$PWD/second; cd "$A"; git status; git -C ../branch status; git -C ../clone status',
  )
  usage(7)
  exec('git -C first status; git -C second status; git -C clone status')
  usage(12)
  usage(12)
  const read = usageReader(root)
  const before = await read(now)
  assert.equal(before.bySession[0].activity, 'code')
  assert.deepEqual(before.bySession[0].current, ['org/alpha', 'org/beta'])
  assert.equal(before.shared, 5)
  assert.deepEqual(
    before.projects.map((p) => [p.name, p.tokens]),
    [
      ['org/alpha', 10],
      ['org/beta', 2],
    ],
  )
  log({ type: 'task_started', turn_id: '2' })
  usage(16)
  exec('gh api repos/Org/beta/issues')
  usage(19)
  exec("cat <<'EOF'\ncd second; git status\nEOF")
  usage(21)
  const after = await read(now)
  assert.deepEqual(await read(now), after)
  assert.equal(after.tokens, 21)
  assert.equal(after.unassigned, 6)
  assert.equal(after.sessions, 1)
  assert.equal(
    after.bySession[0].shares.reduce((sum, row) => sum + row.tokens, 0),
    21,
  )
  assert.equal(after.projects.find((p) => p.name === 'org/beta')?.tokens, 5)
  assert.equal(after.skipped, 0)
  exec('cd first && npm test')
  usage(23)
  const active = await read(now)
  assert.equal(active.bySession[0].activity, 'test')
  assert.equal(active.tokens, 23)
  assert.equal((await read(now + 180000)).bySession[0]?.activity ?? 'pause', 'pause')
  log({ type: 'task_complete', turn_id: '2' })
  assert.equal((await read(now)).bySession[0].activity, 'pause')
  assert.ok(!JSON.stringify(after).includes(root))
})
