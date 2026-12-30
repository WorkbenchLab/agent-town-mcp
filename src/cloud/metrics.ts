import * as z from 'zod'
import type { Usage } from '../usage.ts'

const count = z.int().nonnegative()
const activity = z.enum(['code', 'test', 'research'])
export const reading = z
  .strictObject({
    asOf: count,
    tokens: count,
    turns: count,
    projects: count,
    active: count,
    bots: z.array(activity),
  })
  // Conectores 1.0 informam o total, mas enviam somente os três modos mais recentes.
  .refine((v) => v.bots.length === v.active || (v.active > 3 && v.bots.length === 3))

// Lista explícita de campos públicos. Nenhum nome ou identificador de sessão sai da máquina.
export function summarize(u: Usage) {
  const active = u.bySession
    .filter((s) => s.activity !== 'pause')
    .sort((a, b) => b.lastEvent - a.lastEvent)
  return reading.parse({
    asOf: u.asOf,
    tokens: u.tokens,
    turns: u.turns,
    projects: u.projects.filter((p) => p.name !== 'Sem atribuição' && p.tokens > 0).length,
    active: active.length,
    bots: active.map((s) => s.activity),
  })
}

const calendar = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Sao_Paulo',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
})
export function dayOf(time: number) {
  return calendar.format(time)
}
