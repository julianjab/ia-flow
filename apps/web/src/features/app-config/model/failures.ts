// 8 · Si algo sale mal, puro: las filas de la pantalla ↔ los flujos que la App escribe por ellas.
//
// El motor publica `agent.<id>.failed`, `agent.<id>.interrupted` y `pipeline.<id>.exhausted`, sin
// comodín (`agent.*.failed` no existe): la fila «cualquier agente» es un flujo que escucha el
// aviso de cada agente que no tiene su excepción. Cada fila es UN flujo con un id fijo:
//
//   fallas-falla, fallas-interrumpido            cualquier agente
//   fallas-falla-<agente>, fallas-interrumpido-<agente>   la excepción de un agente
//   fallas-agotado                                los topes elegidos
//
// Una fila sin pasos no escribe flujo: corre lo del motor (terminar).

import type { Step } from './steps'

export type FailureKind = 'failed' | 'interrupted' | 'exhausted'

export interface FailureRow {
  kind: FailureKind
  /** El agente de una excepción; `null` es cualquier agente (y siempre en `exhausted`). */
  agent: string | null
  /** Sólo en `exhausted`: los flujos cuyo tope agotado toma. */
  flows: string[]
  steps: Step[]
}

type FlowDoc = Record<string, unknown> & { id: string; on: string[]; do: Step[] }

export const FAILURE_PREFIX = 'fallas-'
const WORD: Record<FailureKind, string> = {
  failed: 'falla',
  interrupted: 'interrumpido',
  exhausted: 'agotado',
}
const KIND_OF_WORD = new Map(
  Object.entries(WORD).map(([kind, word]) => [word, kind as FailureKind]),
)
const NAME: Record<FailureKind, string> = {
  failed: 'Si algo sale mal: falla',
  interrupted: 'Si algo sale mal: interrumpido',
  exhausted: 'Si algo sale mal: tope agotado',
}

export const isFailureFlow = (id: string) => id.startsWith(FAILURE_PREFIX)

export function failureFlowId(row: Pick<FailureRow, 'kind' | 'agent'>): string {
  const base = `${FAILURE_PREFIX}${WORD[row.kind]}`
  return row.agent ? `${base}-${row.agent}` : base
}

/** La fila de un flujo `fallas-*`, o `null` si el id no es uno de la App. */
export function rowOfFlow(doc: FlowDoc): FailureRow | null {
  const match = /^fallas-(falla|interrumpido|agotado)(?:-(.+))?$/.exec(doc.id)
  const kind = match ? KIND_OF_WORD.get(match[1] as string) : undefined
  if (!match || !kind) return null
  const flows =
    kind === 'exhausted'
      ? doc.on
          .map((type) => /^pipeline\.(.+)\.exhausted$/.exec(type)?.[1])
          .filter((f): f is string => !!f)
      : []
  return { kind, agent: kind === 'exhausted' ? null : (match[2] ?? null), flows, steps: doc.do }
}

/** Las tres filas fijas más las excepciones, en orden: falla, interrumpido, agotado. */
export function rowsOf(docs: readonly FlowDoc[]): FailureRow[] {
  const read = docs.map(rowOfFlow).filter((r): r is FailureRow => r !== null)
  const general = (kind: FailureKind): FailureRow =>
    read.find((r) => r.kind === kind && r.agent === null) ?? {
      kind,
      agent: null,
      flows: [],
      steps: [],
    }
  const exceptions = read.filter((r) => r.agent !== null)
  return [general('failed'), general('interrupted'), general('exhausted'), ...exceptions]
}

/** El flujo de una fila; `null` si no corre nada (sin pasos o sin avisos que escuchar). */
export function flowOfRow(
  row: FailureRow,
  rows: readonly FailureRow[],
  agents: readonly string[],
): FlowDoc | null {
  if (row.steps.length === 0) return null
  let on: string[]
  if (row.kind === 'exhausted') on = row.flows.map((f) => `pipeline.${f}.exhausted`)
  else if (row.agent) on = [`agent.${row.agent}.${row.kind}`]
  else {
    const excepted = new Set(rows.filter((r) => r.kind === row.kind && r.agent).map((r) => r.agent))
    on = agents.filter((a) => !excepted.has(a)).map((a) => `agent.${a}.${row.kind}`)
  }
  if (on.length === 0) return null
  const name = row.agent ? `${NAME[row.kind]} (${row.agent})` : NAME[row.kind]
  return { id: failureFlowId(row), name, on, do: row.steps }
}

export interface FailureChanges {
  puts: FlowDoc[]
  deletes: string[]
}

/** Qué guardar y qué borrar para que los flujos `fallas-*` sean los de las filas. */
export function failureChanges(
  saved: readonly FlowDoc[],
  rows: readonly FailureRow[],
  agents: readonly string[],
): FailureChanges {
  const desired = rows
    .map((row) => flowOfRow(row, rows, agents))
    .filter((d): d is FlowDoc => d !== null)
  const before = new Map(saved.map((doc) => [doc.id, doc]))
  const wanted = new Set(desired.map((doc) => doc.id))
  return {
    puts: desired.filter((doc) => JSON.stringify(before.get(doc.id)) !== JSON.stringify(doc)),
    deletes: saved.map((doc) => doc.id).filter((id) => isFailureFlow(id) && !wanted.has(id)),
  }
}
