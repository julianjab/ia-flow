/**
 * Cuándo se pregunta un merge (pulse-term/T1480): con el PR leído, el CI en verde, al menos una aprobación de una
 * persona que no lo abrió, nadie pidiendo cambios y sin un review pendiente de Julián. Lo que falta se ve en la vista
 * Runner. La misma regla se mira otra vez, con el PR recién leído, justo antes de mergear. Puro.
 */

export type PrFacts = {
  /** El estado del PR en GitHub (`OPEN`, `MERGED`, `CLOSED`): uno que no está abierto no se pregunta (T661). */
  state: string
  /** Su último commit: se mergea sólo el que se vio. */
  head: string
  checks?: { passed: number; total: number }
  /** No tiene checks y ya se les dio tiempo de aparecer. Recién subido el commit todavía no están. */
  no_checks?: true
  /** Aprobaciones de personas, sin contar las cuentas automáticas ni a quien abrió el PR. */
  approvals: number
  /** Quiénes de ésas aprobaron un commit anterior: cuentan, y la pregunta lo dice. */
  approvals_old?: string[]
  additions?: number
  deletions?: number
  files?: number
  /** Quiénes tienen su último review en «changes requested» (pulse-term/T1176). */
  changes_requested?: string[]
  /** A Julián le pidieron review y no lo ha dado. */
  review_mine?: boolean
}

/** Por qué no se pregunta si mergear un PR abierto; `undefined`, se pregunta. */
export function mergeHold(f: PrFacts | undefined): string | undefined {
  if (!f) return 'no pude leer el PR en GitHub'
  if (!f.checks && !f.no_checks) return 'todavía no hay checks en el PR'
  if (f.checks && f.checks.passed < f.checks.total)
    return `el CI no está en verde (${f.checks.passed} de ${f.checks.total})`
  if (f.changes_requested?.length)
    return `pidió cambios ${f.changes_requested.map((u) => `@${u}`).join(', ')}`
  if (f.review_mine) return 'falta tu review'
  if (f.approvals < 1) return 'falta la aprobación de una persona'
  return undefined
}
