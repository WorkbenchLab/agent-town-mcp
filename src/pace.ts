import { createHash } from 'node:crypto'
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { syncEvery } from './cloud/config.ts'
import { dayOf } from './cloud/metrics.ts'

const prefix = 'agent-town-sync-'
type Reading = { asOf: number }

// Espaça as tentativas automáticas quando a sala recusa ou não responde.
export function retrier(now = Date.now) {
  let wait = 0,
    next = 0
  return {
    ready: () => now() >= next,
    ok() {
      wait = next = 0
    },
    fail(message: string) {
      // Uma sessão vencida só volta com outro login, que cria um controle novo.
      if (/^Sessão (expirada|inválida)/.test(message)) next = Infinity
      else {
        wait = Math.min(wait * 2 || 15000, syncEvery)
        next = now() + wait
      }
    },
  }
}

// Cada sessão do Codex abre um conector. Os arquivos em `dir` fazem todos dividirem um envio só.
export function pacer(dir: string, session: string, now = Date.now) {
  const id = prefix + createHash('sha256').update(session).digest('hex').slice(0, 12)
  const lastFile = join(dir, id + '.json')
  function last(): { asOf: number; content: string } | undefined {
    try {
      const data = JSON.parse(readFileSync(lastFile, 'utf8'))
      if (Number.isSafeInteger(data.asOf) && typeof data.content === 'string') return data
    } catch {}
  }
  // O horário muda a cada leitura e não conta. O dia conta, porque o placar recomeça à meia-noite.
  const content = ({ asOf, ...rest }: Reading) => JSON.stringify([dayOf(asOf), rest])
  return {
    // Um único processo recebe true em cada intervalo: o sistema só deixa um criar o arquivo.
    claim() {
      const slot = Math.floor(now() / syncEvery)
      mkdirSync(dir, { recursive: true, mode: 0o700 })
      try {
        writeFileSync(join(dir, id + '.' + slot), '', { mode: 0o600, flag: 'wx' })
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === 'EEXIST') return false
        throw e
      }
      for (const name of readdirSync(dir)) {
        const old = name.startsWith(prefix) && /\.(\d+)$/.exec(name)?.[1]
        if (old && Number(old) < slot - 1) rmSync(join(dir, name), { force: true })
      }
      return true
    },
    changed: (data: Reading) => last()?.content !== content(data),
    sent(data: Reading) {
      const temp = lastFile + '.' + process.pid + '.tmp'
      writeFileSync(temp, JSON.stringify({ asOf: data.asOf, content: content(data) }), {
        mode: 0o600,
      })
      renameSync(temp, lastFile)
    },
    get lastSync() {
      return last()?.asOf
    },
  }
}
