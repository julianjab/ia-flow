/**
 * Una pipeline del engine → las tarjetas que la componen, o por qué no entra como tarjeta. Puro.
 *
 * Entra si cada paso es un agente (con su `when`, `whenText` y `brief`), si con varios pasos corre
 * el primero que aplica (`firstMatch`) y si sus eventos son de los que conoce la tarjeta. La
 * columna sale de los filtros de estado (`item.status`, `to`); los filtros que el generador pone
 * solo (la columna, el eco del bot, el comentario de una persona) no quedan como condiciones.
 */
import type { ConditionLeaf } from '@ia-flow/agent-engine'
import type { PipelineDoc } from '@ia-flow/agent-engine-definitions'
import type { AgentCard, CardRun, CardTrigger, ConditionRow, ManualPiece } from './card.js'

const TRIGGERS: Record<string, CardTrigger> = {
  'issue.status_changed': 'arrive',
  'issue.created': 'created',
  'issue.opened': 'created',
  'projects_v2_item.edited': 'card_edited',
  issue_comment: 'comment',
  check_suite: 'ci',
  workflow_run: 'ci',
  pull_request_review: 'pr_review',
  pull_request: 'pull_request',
  'issue.labeled': 'labeled',
  'issue.unlabeled': 'unlabeled',
  'issue.unblocked': 'unblocked',
  'issue.blockers_refined': 'blockers_refined',
  'issue.related_merged': 'related_merged',
  'issue.pr_conflict': 'pr_conflict',
  'issue.base_merged': 'base_merged',
  'issue.child_status_changed': 'child_status_changed',
  'issue.child_labeled': 'child_labeled',
  'issue.child_closed': 'child_closed',
}

const STEP_KEYS = new Set(['agent', 'when', 'whenText', 'brief', 'id'])

/** Claves que no cambian la tarjeta (la identidad de la pipeline, su orden). */
const IGNORED_KEYS = new Set([
  'id',
  'name',
  'on',
  'when',
  'whenText',
  'do',
  'firstMatch',
  'scope',
  'position',
])

/** Los filtros del eco: el comentario del propio pipeline, el de un bot, la card que edita GitHub. */
const ECHO = [
  (row: ConditionLeaf) => row.field === 'fieldName' && row.op === 'notIn',
  (row: ConditionLeaf) =>
    row.field === 'body' && row.op === 'matches' && String(row.value).includes('ia-flow:'),
  (row: ConditionLeaf) =>
    (row.field === 'author' || row.field === 'reviewer') &&
    row.op === 'matches' &&
    String(row.value).includes('bot\\]'),
  (row: ConditionLeaf) =>
    row.field === 'action' &&
    row.op === 'eq' &&
    ['created', 'completed'].includes(String(row.value)),
]

/** La fila es parte de una cadena con `o`: sacarla cambiaría lo que significa la lista. */
function inOrChain(rows: ConditionRow[], index: number): boolean {
  return rows[index].logic === 'or' || rows[index + 1]?.logic === 'or'
}

function statusOf(row: ConditionLeaf): string[] | undefined {
  const field = row.field === 'item.status' || row.field === 'to'
  if (!field) return undefined
  if (row.op === 'eq' && typeof row.value === 'string') return [row.value]
  if (row.op === 'in' && Array.isArray(row.value)) return row.value.map(String)
  return undefined
}

interface Split {
  columns?: string[]
  rest: ConditionRow[]
  problem?: string
}

/** Separa de una lista de condiciones su columna y los filtros del generador. */
function split(rows: ConditionRow[] = []): Split {
  let columns: string[] | undefined
  const rest: ConditionRow[] = []
  for (const [index, row] of rows.entries()) {
    // Un grupo no es un filtro del generador: queda como condición.
    const leaf = 'field' in row ? row : undefined
    const status = leaf && statusOf(leaf)
    const own = status !== undefined || (leaf !== undefined && ECHO.some((echo) => echo(leaf)))
    if (own && inOrChain(rows, index)) {
      return { rest, problem: `el filtro ${leaf?.field} se combina con «o»` }
    }
    if (status) columns = columns ? columns.filter((c) => status.includes(c)) : status
    else if (!own) rest.push(row)
  }
  // La primera fila que queda no se combina con nada: su `logic` ya no dice nada.
  if (rest[0]?.logic) rest[0] = { ...rest[0], logic: undefined }
  return { columns, rest }
}

function intersect(a?: string[], b?: string[]): (string | null)[] {
  if (!a && !b) return [null]
  if (!a || !b) return (a ?? b) as string[]
  return a.filter((column) => b.includes(column))
}

function hasOr(rows: ConditionRow[]): boolean {
  return rows.some((row) => row.logic === 'or')
}

export type PipelineRead = { cards: AgentCard[] } | { manual: ManualPiece }

/** Por qué los pasos no son tarjetas: uno que no es un agente, o que lleva algo más. */
function stepProblems(doc: PipelineDoc): string[] {
  const reasons = doc.do.map((step) => {
    if (typeof step.agent !== 'string') {
      const kind = Object.keys(step).find(
        (key) => !['when', 'whenText', 'id', 'with'].includes(key),
      )
      return `corre un paso que no es un agente (${kind ?? '?'})`
    }
    const extra = Object.keys(step).filter((key) => !STEP_KEYS.has(key))
    return extra.length > 0 ? `el paso de ${step.agent} lleva ${extra.join(', ')}` : ''
  })
  if (doc.do.length > 1 && !doc.firstMatch) {
    reasons.push('varios pasos corren a la vez (sin firstMatch)')
  }
  return reasons
}

export function readPipeline(doc: PipelineDoc): PipelineRead {
  const unknown = doc.on.filter((event) => !TRIGGERS[event])
  const pipeline = split(doc.when)
  const steps = doc.do.map((step) => split(step.when as ConditionRow[] | undefined))
  const reasons = [
    unknown.length > 0 ? `eventos sin tarjeta: ${unknown.join(', ')}` : '',
    ...stepProblems(doc),
    pipeline.problem ?? '',
    ...steps.map((step, index) =>
      step.problem ? `${String(doc.do[index].agent)}: ${step.problem}` : '',
    ),
  ].filter(Boolean)
  if (reasons.length > 0) {
    return { manual: { kind: 'pipeline', id: doc.id, reasons: [...new Set(reasons)] } }
  }

  const triggers = [...new Set(doc.on.map((event) => TRIGGERS[event]))]
  const advanced = Object.keys(doc).filter((key) => !IGNORED_KEYS.has(key))
  const cards = doc.do.flatMap((step, order) => {
    const own = steps[order]
    const run: CardRun = {
      pipeline: doc.id,
      order,
      triggers,
      conditions: { pipeline: pipeline.rest, step: own.rest },
      grouped: hasOr(pipeline.rest) || hasOr(own.rest),
      judge: doc.whenText !== undefined || step.whenText !== undefined,
      ...(typeof step.brief === 'string' ? { brief: step.brief } : {}),
      advanced,
    }
    return intersect(pipeline.columns, own.columns).map((column) => ({
      agent: String(step.agent),
      column,
      runs: [run],
    }))
  })
  return { cards }
}
