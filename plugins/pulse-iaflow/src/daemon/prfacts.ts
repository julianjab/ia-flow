/**
 * Lo del PR que acompaña la pregunta de merge (checks, aprobaciones, ±): el runner no lo publica,
 * así que se lee con el `gh` de Julián (sólo lectura) y se guarda 5 minutos. Sin `gh` o sin red, la
 * pregunta sale igual, sin esa línea.
 */

import { splitRef } from '../model/cards.js'
import type { PrFacts } from '../pulse/asks.js'
import type { Exec } from '../runner/token.js'

const TTL = 5 * 60_000

export function parsePrView(json: any): PrFacts {
  const checks = Array.isArray(json?.statusCheckRollup) ? json.statusCheckRollup : []
  const passed = checks.filter((c: any) =>
    ['SUCCESS', 'NEUTRAL', 'SKIPPED'].includes(
      String(c?.conclusion ?? c?.state ?? '').toUpperCase(),
    ),
  ).length
  const reviews = Array.isArray(json?.reviews) ? json.reviews : []
  const approvers = new Set(
    reviews.filter((r: any) => r?.state === 'APPROVED').map((r: any) => r?.author?.login ?? '?'),
  )
  const changes = changesRequested(reviews)
  return {
    ...(typeof json?.state === 'string' ? { state: json.state } : {}),
    ...(checks.length ? { checks: { passed, total: checks.length } } : {}),
    approvals: approvers.size,
    ...(typeof json?.additions === 'number' ? { additions: json.additions } : {}),
    ...(typeof json?.deletions === 'number' ? { deletions: json.deletions } : {}),
    ...(typeof json?.changedFiles === 'number' ? { files: json.changedFiles } : {}),
    ...(changes.length ? { changes_requested: changes } : {}),
  }
}

/**
 * Quiénes tienen su último review en «changes requested» (pulse-term/T1176). Un comentario no cambia lo que pidió
 * antes; una aprobación o un review descartado (`DISMISSED`), sí. Los reviews llegan del más viejo al más nuevo.
 */
export function changesRequested(reviews: any[]): string[] {
  const last = new Map<string, string>()
  for (const r of reviews) {
    const state = String(r?.state ?? '')
    if (state === 'COMMENTED' || state === 'PENDING') continue
    last.set(r?.author?.login ?? '?', state)
  }
  return [...last].filter(([, s]) => s === 'CHANGES_REQUESTED').map(([who]) => who)
}

export class PrFactsCache {
  private readonly cache = new Map<string, { at: number; facts: PrFacts }>()

  constructor(
    private readonly run: Exec,
    private readonly prOf: (ref: string) => number | undefined,
  ) {}

  /** Lo del PR de `ref`; con `fresh`, sin la caché (antes de preguntar si mergear, T661). */
  async get(ref: string, now = Date.now(), fresh = false): Promise<PrFacts | undefined> {
    const hit = this.cache.get(ref)
    if (hit && !fresh && now - hit.at < TTL) return hit.facts
    const pr = this.prOf(ref)
    if (!pr) return undefined
    const { repo } = splitRef(ref)
    const out = await this.run([
      'gh',
      'pr',
      'view',
      String(pr),
      '-R',
      repo,
      '--json',
      'state,statusCheckRollup,reviews,additions,deletions,changedFiles',
    ])
    if (out.code !== 0) return undefined
    try {
      const facts = parsePrView(JSON.parse(out.stdout))
      this.cache.set(ref, { at: now, facts })
      return facts
    } catch {
      return undefined
    }
  }
}
