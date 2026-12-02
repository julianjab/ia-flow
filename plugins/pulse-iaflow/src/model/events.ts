/**
 * Lo que pasó entre dos lecturas del runner, como eventos `ia-flow.*` (los que publica `control.sock`
 * y declara `flow_events` en el manifiesto). Sale de comparar las cards de antes con las de ahora:
 * así un evento que el stream no mandó (el runner se reinició, pulse-iaflowd estuvo caído) igual
 * sale al reconciliar. Puro.
 */
import { type Card, failed } from './cards.js'

export const FLOW_EVENTS = {
  'ia-flow.card.needs_you': 'Una card te necesita',
  'ia-flow.card.prd_ready': 'Un PRD quedó para aprobar',
  'ia-flow.card.pr_ready': 'Un PR quedó aprobado y verde, para mergear',
  'ia-flow.card.ci_red': 'El CI de una card quedó en rojo',
  'ia-flow.card.doubt': 'El agente tiene una duda',
  'ia-flow.card.runs_cap': 'Una card llegó al tope de ejecuciones',
  'ia-flow.card.done': 'Una card terminó (salió del tablero o pasó a Done)',
  'ia-flow.runner.down': 'El runner no contesta',
  'ia-flow.runner.up': 'El runner volvió',
  'ia-flow.cost': 'Una card pasó el tope de costo',
} as const

export type FlowType = keyof typeof FLOW_EVENTS

export type FlowEvent = {
  type: FlowType
  ref?: string
  repo?: string
  payload: Record<string, unknown>
}

const RUNS_CAP = /max.?runs|tope de (ejecuciones|reintentos|corridas)|runs? cap/i
const CI_RED = /\bci\b|ci_/i

function payload(c: Card, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    ref: c.ref,
    title: c.title,
    url: c.url,
    status: c.status ?? null,
    group: c.group ?? null,
    kind: c.kind ?? null,
    why: c.why ?? null,
    pr: c.pr?.number ?? null,
    usd: Math.round(c.cost_usd * 100) / 100,
    ...extra,
  }
}

function ev(type: FlowType, c: Card, extra?: Record<string, unknown>): FlowEvent {
  return { type, ref: c.ref, repo: c.repo, payload: payload(c, extra) }
}

const capped = (c: Card) =>
  RUNS_CAP.test(`${c.why ?? ''} ${c.last?.failure?.message ?? ''} ${c.last?.close_reason ?? ''}`)

const ciRed = (c: Card) => !!c.last && failed(c) && CI_RED.test(c.last.exit ?? '')

/** Los eventos de pasar de `prev` a `next`. Sin `prev` (la primera lectura), ninguno de card. */
export function diff(prev: Card[] | null, next: Card[], opts: { card_usd: number }): FlowEvent[] {
  if (!prev) return []
  const before = new Map(prev.map((c) => [c.ref, c]))
  const out: FlowEvent[] = []
  for (const c of next) {
    const p = before.get(c.ref)
    before.delete(c.ref)
    const newKind = c.kind && (p?.kind !== c.kind || p?.group !== c.group)
    if (c.group === 'need' && newKind) out.push(ev('ia-flow.card.needs_you', c))
    if (newKind && c.kind === 'prd') out.push(ev('ia-flow.card.prd_ready', c))
    if (newKind && c.kind === 'merge') out.push(ev('ia-flow.card.pr_ready', c))
    if (newKind && c.kind === 'doubt')
      out.push(ev('ia-flow.card.doubt', c, { said: c.agent_said ?? null }))
    const newRun = c.last?.id !== p?.last?.id
    if (ciRed(c) && newRun) out.push(ev('ia-flow.card.ci_red', c, { exit: c.last?.exit }))
    if (capped(c) && !(p && capped(p))) out.push(ev('ia-flow.card.runs_cap', c))
    if (c.status === 'Done' && p && p.status !== 'Done') out.push(ev('ia-flow.card.done', c))
    if (p && p.cost_usd < opts.card_usd && c.cost_usd >= opts.card_usd)
      out.push(ev('ia-flow.cost', c, { threshold: opts.card_usd }))
  }
  // Las que salieron del tablero abierto: se cerraron (mergeadas o cerradas a mano).
  for (const p of before.values()) if (p.status !== 'Done') out.push(ev('ia-flow.card.done', p))
  return out
}
