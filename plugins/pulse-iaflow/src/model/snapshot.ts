/**
 * Lo que pulse-iaflowd sabe del runner en un momento: las cards, sus épicas, por qué no corrió cada
 * una quieta, la salud del runner y lo que se terminó hoy. Es lo que guarda en `cache.json` y de lo
 * que sale la vista, los indicadores y las preguntas. Puro (salvo el tipo).
 */
import type { EpicDetail, ExplainResult, RunnerCapacity } from '@ia-flow/shared'

import type { Card } from './cards.js'

export type RunnerHealth = {
  url: string
  version?: string
  /** El stream está abierto. */
  live: boolean
  /** Abierto pero sin pings (o lecturas que tardan): «runner lento». */
  slow: boolean
  /** Desde cuándo no contesta (ms). */
  down_since?: number
  /** El último error (sin tokens: sólo el mensaje del pedido). */
  error?: string
}

export type DoneItem = { ref: string; title: string; url: string; at: number; pr?: number }

export type Snapshot = {
  at: number
  runner: RunnerHealth
  cards: Card[]
  capacity?: RunnerCapacity
  epics: Record<string, EpicDetail>
  /** Por qué no corrió una card quieta, en una frase. */
  explains: Record<string, string>
  done_today: DoneItem[]
  /** Por qué no se pregunta el merge de cada card que lo espera (`pulse/merge.ts`). */
  holds?: Record<string, string>
}

export const emptySnapshot = (url: string): Snapshot => ({
  at: 0,
  runner: { url, live: false, slow: false },
  cards: [],
  epics: {},
  explains: {},
  done_today: [],
})

/** «Por qué no corrió», en una frase: el porqué de la bandeja y lo que dijo cada pipeline. */
export function explainSentence(why: string | undefined, result: ExplainResult | null): string {
  const parts: string[] = []
  if (why) parts.push(why.replace(/\.$/, ''))
  const ran = result?.decisions.filter((d) => d.verdict === 'ran') ?? []
  if (result && !ran.length) {
    const reasons = [
      ...new Set(result.decisions.map((d) => d.reason).filter((r): r is string => !!r)),
    ]
    if (reasons.length) parts.push(`ninguna pipeline la toma: ${reasons.slice(0, 2).join('; ')}`)
    else parts.push('ninguna pipeline la toma con su último evento')
  }
  const s = parts.join('; ')
  return s ? `${s.charAt(0).toUpperCase()}${s.slice(1)}.` : ''
}
