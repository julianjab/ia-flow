/**
 * La sesión «custodia del runner» (SPEC-39 §6) y lo que pulse-iaflow le anota: ✋ N (te necesitan,
 * `warn`), ▶ N (corriendo, `ok`) o, con el runner mal, uno solo: «runner caído» o «runner lento».
 * Va en `meta.indicators` con `owner: "iaflow"` (docs/protocol.md, «indicators»). Si el panel es la
 * custodia (`meta.role = "custodia"` de cualquier owner), además el ícono del tablero y la fase en
 * `meta.summary`; si no hay custodia, los indicadores van al panel de la ★ (`owners.user.meta.lead`).
 * Puro.
 */
import { ballOf, short } from '../model/cards.js'
import type { Snapshot } from '../model/snapshot.js'

export type Pane = {
  id: string
  /** El nombre de la barra (para `session:<nombre>`, T708). */
  name?: string | null
  group?: string | null
  meta?: Record<string, unknown> | null
  owners?: Record<string, { meta?: Record<string, unknown> | null } | undefined> | null
}

const metaOf = (p: Pane): Record<string, unknown>[] => [
  p.meta ?? {},
  ...Object.values(p.owners ?? {}).map((o) => o?.meta ?? {}),
]

export const isCustodia = (p: Pane) => metaOf(p).some((m) => m.role === 'custodia')
const isLead = (p: Pane) => p.owners?.user?.meta?.lead === true

/** El panel donde van los indicadores, y si es la custodia. */
export function target(panes: Pane[], group: string): { pane: string; custodia: boolean } | null {
  const custodia = panes.find(isCustodia)
  if (custodia) return { pane: custodia.id, custodia: true }
  const leads = panes.filter(isLead)
  const lead = (group && leads.find((p) => p.group === group)) || leads[0]
  return lead ? { pane: lead.id, custodia: false } : null
}

export type Indicator = {
  text: string
  tone?: string
  glyph?: string
  detail?: string
  at?: number
}

export function indicators(snap: Snapshot, now: number): Record<string, Indicator | null> {
  const r = snap.runner
  if (r.down_since || (!r.live && snap.at > 0)) {
    return {
      runner: {
        text: 'runner caído',
        tone: 'bad',
        detail: `El runner de ia-flow no contesta${r.error ? `: ${r.error}` : ''}`,
        ...(r.down_since ? { at: r.down_since } : {}),
      },
      needs: null,
      running: null,
    }
  }
  if (r.slow)
    return {
      runner: {
        text: 'runner lento',
        tone: 'warn',
        detail: 'El stream del runner no manda nada hace rato',
      },
      needs: null,
      running: null,
    }
  const balls = snap.cards.map((c) => ({ c, b: ballOf(c) }))
  const mine = balls.filter((x) => x.b.who === 'you')
  const running = balls.filter((x) => x.b.who === 'runner')
  return {
    runner: null,
    needs: mine.length
      ? {
          text: `✋ ${mine.length}`,
          tone: 'warn',
          detail: mine
            .map((x) => `${short(x.c.ref)} ${x.b.text}`)
            .join('\n')
            .slice(0, 280),
          at: now,
        }
      : null,
    running: running.length
      ? {
          text: `▶ ${running.length}`,
          tone: 'ok',
          detail: running
            .map((x) => `${short(x.c.ref)} ${x.b.text}`)
            .join('\n')
            .slice(0, 280),
        }
      : null,
  }
}

/** La fase de la custodia (37 §4): lo que está esperando ahora, en una línea. */
export function phase(snap: Snapshot): string {
  if (snap.runner.down_since) return 'Runner caído'
  const balls = snap.cards.map((c) => ({ c, b: ballOf(c) }))
  const ci = balls.find((x) => x.b.who === 'ci')
  if (ci) return `Esperando CI de ${short(ci.c.ref)}`
  const review = snap.cards.filter((c) => c.status === 'Review').length
  if (review) return `${review} ${review === 1 ? 'card' : 'cards'} en Review`
  const run = balls.find((x) => x.b.who === 'runner')
  if (run) return `${run.b.text} en ${short(run.c.ref)}`
  return 'Runner quieto'
}

/** El `meta` que se anota (con `owner: "iaflow"`). */
export function annotation(
  snap: Snapshot,
  custodia: boolean,
  now: number,
): Record<string, unknown> {
  const meta: Record<string, unknown> = { indicators: compact(indicators(snap, now)) }
  if (custodia) {
    meta.icon = { glyph: '▤', name: 'runner' }
    const pending = snap.cards.filter((c) => ballOf(c).who === 'you').length
    meta.summary = { text: phase(snap), pending, at: now }
  }
  return meta
}

/**
 * Lo que decide si hay algo nuevo que anotar: el `meta` sin los `at` que son «ahora» (el de `needs`
 * cambia en cada llamada y re-anotaba en bucle, T288) y con el resumen reducido a su texto. El `at`
 * de `runner` es `down_since` (estable) y se queda.
 */
export function annotationKey(meta: Record<string, unknown>, pane: string): string {
  const indicators = meta.indicators as Record<string, Indicator> | null | undefined
  const needs = indicators?.needs
  const stable = needs ? { ...indicators, needs: { ...needs, at: undefined } } : indicators
  return JSON.stringify({
    ...meta,
    indicators: stable,
    summary: (meta.summary as { text?: string } | undefined)?.text ?? null,
    pane,
  })
}

function compact(map: Record<string, Indicator | null>): Record<string, Indicator> | null {
  const out = Object.fromEntries(Object.entries(map).filter(([, v]) => v)) as Record<
    string,
    Indicator
  >
  return Object.keys(out).length ? out : null
}
