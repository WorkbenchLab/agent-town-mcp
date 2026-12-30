import { createReadStream } from 'node:fs'
import { readdir, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, basename } from 'node:path'
import { repositories, repositoryLocator } from './repositories.ts'

const empty = () => ({ tokens: 0, input: 0, cached: 0, output: 0 })
function session() {
  return {
    id: '',
    cwd: '',
    started: 0,
    lastEvent: 0,
    working: false,
    task: 'code',
    allocations: new Map<string, number>(),
    pending: new Set<string>(),
    command: false,
    active: [] as string[],
    turnId: '',
    shared: 0,
    offset: 0,
    inode: 0,
    previous: empty(),
    usage: empty(),
    turns: new Set<string>(),
    events: 0,
    skipped: 0,
  }
}
type Session = ReturnType<typeof session>
function allocate(s: Session, delta: number) {
  if (!delta) return
  if (s.command) {
    s.active = [...s.pending].sort()
    s.command = false
    s.pending.clear()
  }
  const keys = s.active.length ? s.active : ['']
  if (keys.length > 1) s.shared += delta
  const each = Math.floor(delta / keys.length)
  keys.forEach((key, i) => {
    const part = each + Number(i < delta % keys.length)
    if (part) s.allocations.set(key, (s.allocations.get(key) ?? 0) + part)
  })
}

type Locate = ReturnType<typeof repositoryLocator>
function consume(line: Buffer, s: Session, start: number, now: number, locate: Locate) {
  const header = line.toString('utf8', 0, 200)
  if (
    !/"type"\s*:\s*"(session_meta|token_count|task_complete|turn_aborted|task_started|item_completed)"/.test(
      header,
    )
  )
    return true
  if (
    header.includes('"item_completed"') &&
    !/"type"\s*:\s*"(CommandExecution|FileChange|PatchApply)"/.test(line.toString('utf8', 0, 650))
  )
    return true
  try {
    const event = JSON.parse(line.toString())
    const p = event.payload
    if (event.type === 'session_meta') {
      if (!s.id) {
        s.id = p.id
        s.cwd = p.cwd || ''
        s.started = Date.parse(event.timestamp)
      }
      return true
    }
    if (event.type !== 'event_msg') return true
    const ts = Date.parse(event.timestamp)
    if (!Number.isFinite(ts)) throw Error()
    if (ts > now) return false
    if (ts >= start && p.type === 'task_started') {
      s.active = []
      s.command = false
      s.pending.clear()
      s.turnId = p.turn_id
      s.task = 'code'
      s.working = true
      s.lastEvent = ts
    }
    if (
      ts >= start &&
      p.type === 'item_completed' &&
      (!s.turnId || !p.turn_id || p.turn_id === s.turnId)
    ) {
      s.command = true
      s.lastEvent = ts
      s.working = true
      const cmd = p.item.command
      const executable = String(Array.isArray(cmd) ? cmd.at(-1) : (cmd ?? '')).split('<<')[0]
      s.task = /\b(test|pytest|vitest|verify|typecheck|lint|playwright|check)\b/.test(executable)
        ? 'test'
        : /\b(rg|grep|find|cat|head|less|search)\b/.test(executable)
          ? 'research'
          : 'code'
      for (const key of repositories(p.item, s.cwd, locate)) s.pending.add(key)
    }
    if (ts >= start && (p.type === 'task_complete' || p.type === 'turn_aborted')) {
      if (!p.turn_id || !s.turnId || p.turn_id === s.turnId) s.working = false
      if (p.type === 'task_complete' && p.turn_id) s.turns.add(p.turn_id)
    }
    const u = p.type === 'token_count' && p.info?.total_token_usage
    if (u) {
      const next = {
        tokens: u.total_tokens,
        input: u.input_tokens,
        cached: u.cached_input_tokens ?? 0,
        output: u.output_tokens,
      }
      if (!Object.values(next).every((v) => Number.isSafeInteger(v) && v >= 0)) throw Error()
      if (ts >= start) {
        s.events++
        const reset = next.tokens < s.previous.tokens
        const change = next.tokens - (reset ? 0 : s.previous.tokens)
        if (change > 0) s.lastEvent = ts
        allocate(s, change)
        for (const field of Object.keys(next) as (keyof typeof next)[]) {
          s.usage[field] += Math.max(0, next[field] - (reset ? 0 : s.previous[field]))
        }
      }
      s.previous = next
    }
  } catch {
    s.skipped++
  }
  return true
}

// Só avança até a última linha completa. Uma sessão antiga fornece a base do dia.
async function append(
  file: string,
  s: Session,
  size: number,
  start: number,
  now: number,
  locate: Locate,
) {
  if (size <= s.offset) return
  let rest = Buffer.alloc(0)
  for await (const block of createReadStream(file, {
    start: s.offset,
    end: size - 1,
    highWaterMark: 512 * 1024,
  })) {
    const data = Buffer.concat([rest, block])
    let pos = 0,
      end
    while ((end = data.indexOf(10, pos)) >= 0) {
      if (!consume(data.subarray(pos, end), s, start, now, locate)) return
      s.offset += end + 1 - pos
      pos = end + 1
    }
    rest = data.subarray(pos)
  }
}

export function usageReader(root = process.env.CODEX_HOME || join(homedir(), '.codex')) {
  let day = -1
  let lastRead = 0
  const cache = new Map<string, Session>()
  return async function read(now = Date.now()) {
    const start = new Date(now).setHours(0, 0, 0, 0)
    if (start !== day || now < lastRead) {
      cache.clear()
      day = start
    }
    lastRead = now
    const locate = repositoryLocator()
    const unique = new Map<string, Session>()
    let skipped = 0
    for (const dir of ['sessions', 'archived_sessions']) {
      const path = join(root, dir)
      const entries = await readdir(path, { recursive: true, withFileTypes: true }).catch((err) => {
        if (err.code === 'ENOENT' && dir === 'archived_sessions') return []
        throw err
      })
      for (const entry of entries) {
        if (!entry.isFile() || !entry.name.endsWith('.jsonl')) continue
        const file = join(entry.parentPath, entry.name)
        try {
          const info = await stat(file)
          if (info.mtimeMs < start) continue
          let s = cache.get(file)
          if (!s || s.inode !== info.ino || info.size < s.offset) {
            s = session()
            s.inode = info.ino
            cache.set(file, s)
          }
          await append(file, s, info.size, start, now, locate)
          skipped += s.skipped
          if (!s.events && !s.turns.size) continue
          if (!s.id) {
            skipped++
            continue
          }
          const old = unique.get(s.id)
          if (!old || old.offset < s.offset) unique.set(s.id, s)
        } catch {
          skipped++
        }
      }
    }
    const totals = { ...empty(), turns: 0, sessions: unique.size, events: 0 }
    const projects = new Map<string, { name: string; tokens: number; sessions: number }>()
    const roots = [...new Set([...unique.values()].flatMap((s) => [...s.allocations.keys()]))]
    const labels = new Map(
      roots.map((root) => {
        const same = roots.filter((r) => basename(r) === basename(root))
        const name = !root
          ? 'Sem atribuição'
          : root.startsWith('github:')
            ? root.slice(7)
            : same.length === 1
              ? basename(root)
              : basename(root) + ' #' + (same.sort().indexOf(root) + 1)
        return [root, name] as const
      }),
    )
    let shared = 0
    const bySession = []
    for (const s of unique.values()) {
      const shares = []
      for (const [root, tokens] of s.allocations) {
        const name = labels.get(root)!
        const p = projects.get(root) ?? { name, tokens: 0, sessions: 0 }
        p.tokens += tokens
        p.sessions++
        projects.set(root, p)
        shares.push({ name, tokens })
      }
      if (shares.reduce((sum, p) => sum + p.tokens, 0) !== s.usage.tokens)
        throw Error('Rateio inconsistente')
      shared += s.shared
      bySession.push({
        started: s.started,
        lastEvent: s.lastEvent,
        activity: s.working && now - s.lastEvent < 180000 ? s.task : 'pause',
        current: s.active.map((k) => labels.get(k)).filter(Boolean),
        tokens: s.usage.tokens,
        turns: s.turns.size,
        shares: shares.sort((a, b) => b.tokens - a.tokens),
      })
      totals.turns += s.turns.size
      totals.events += s.events
      for (const k of Object.keys(s.usage) as (keyof typeof s.usage)[]) totals[k] += s.usage[k]
    }
    return {
      asOf: now,
      skipped,
      ...totals,
      shared,
      unassigned: projects.get('')?.tokens ?? 0,
      bySession: bySession.sort((a, b) => a.started - b.started),
      projects: [...projects.values()].sort((a, b) => b.tokens - a.tokens),
    }
  }
}
export type Usage = Awaited<ReturnType<ReturnType<typeof usageReader>>>
