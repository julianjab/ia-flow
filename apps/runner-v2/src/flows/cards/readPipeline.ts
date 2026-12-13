/**
 * Una pipeline del engine → las tarjetas que la componen, o por qué no entra como tarjeta. Puro.
 *
 * Entra si cada paso es un agente (con su `when`, `whenText` y `brief`), si con varios pasos corre
 * el primero que aplica (`firstMatch`) y si sus eventos son de los que conoce la tarjeta. Las
 * condiciones se leen en forma canónica (`canonicalRows`): la columna (`item.status`, `to`) y los
 * filtros del eco son conjunciones que la tarjeta no muestra; dentro de un «o» no son separables y
 * la pipeline queda a mano.
 */
import type { ConditionLeaf } from '@ia-flow/agent-engine'
import type { PipelineDoc } from '@ia-flow/agent-engine-definitions'
import type {
  AgentCard,
  CardPlace,
  CardRun,
  ColumnField,
  ConditionRow,
  ManualPiece,
} from './card.js'
import { canonicalRows } from './conditions.js'
import { TRIGGERS } from './triggers.js'

const STEP_KEYS = new Set(['agent', 'when', 'whenText', 'brief'])

/** Claves que son la tarjeta; el resto (`exclusive`, `ifRunning`, `name`…) va a "Avanzado". */
const CARD_KEYS = new Set(['id', 'on', 'when', 'whenText', 'do', 'firstMatch'])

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

const isLeaf = (row: ConditionRow): row is ConditionLeaf => 'field' in row

/** La columna que filtra una fila. `to` es la columna sólo si todos los eventos son un cambio de
 *  estado de la card: en otro (`issue.child_status_changed`) es el estado de otra cosa. */
function statusOf(row: ConditionLeaf, toIsColumn: boolean): string[] | undefined {
  if (row.field !== 'item.status' && !(row.field === 'to' && toIsColumn)) return undefined
  if (row.op === 'eq' && typeof row.value === 'string') return [row.value]
  if (row.op === 'in' && Array.isArray(row.value)) return row.value.map(String)
  return undefined
}

const isOwn = (row: ConditionLeaf, toIsColumn: boolean) =>
  statusOf(row, toIsColumn) !== undefined || ECHO.some((echo) => echo(row))

interface Split {
  columns?: string[]
  field?: ColumnField
  echo: ConditionRow[]
  rest: ConditionRow[]
  problem?: string
}

/** Una conjunción simple: la columna, un filtro del eco o una condición. */
function addLeaf(out: Split, row: ConditionLeaf, toIsColumn: boolean): void {
  const status = statusOf(row, toIsColumn)
  if (status) {
    out.columns = out.columns ? out.columns.filter((c) => status.includes(c)) : status
    out.field ??= row.field as ColumnField
  } else if (ECHO.some((echo) => echo(row))) out.echo.push(row)
  else out.rest.push(row)
}

/** Separa de un `when` su columna y los filtros del eco. */
function split(rows: ConditionRow[] | undefined, toIsColumn: boolean): Split {
  const out: Split = { echo: [], rest: [] }
  for (const row of canonicalRows(rows)) {
    if (isLeaf(row)) {
      addLeaf(out, row, toIsColumn)
      continue
    }
    const own = deep(row).find((leaf) => isOwn(leaf, toIsColumn))
    if (own) return { ...out, problem: `el filtro ${own.field} se combina con «o»` }
    out.rest.push(row)
  }
  return out
}

/** Las filas simples de un grupo o un `not`, a cualquier profundidad. Un `ref` no se abre: sus
 *  filas son de una condición con nombre, no de esta tarjeta. */
function deep(row: ConditionRow): ConditionLeaf[] {
  if (isLeaf(row)) return [row]
  if ('ref' in row) return []
  if ('not' in row) return deep(row.not)
  return (('any' in row ? row.any : row.all) ?? []).flatMap(deep)
}

function places(a?: string[], b?: string[]): CardPlace[] {
  if (!a && !b) return [{ anywhere: true }]
  const columns = !a || !b ? ((a ?? b) as string[]) : a.filter((column) => b.includes(column))
  return columns.map((column) => ({ column }))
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

const hasOr = (rows: ConditionRow[] = []): boolean =>
  rows.some((row) => row.logic === 'or' || !isLeaf(row))

export function readPipeline(doc: PipelineDoc): PipelineRead {
  const unknown = doc.on.filter((event) => !TRIGGERS[event])
  const toIsColumn = doc.on.every((event) => event === 'issue.status_changed')
  const pipeline = split(doc.when, toIsColumn)
  const steps = doc.do.map((step) => split(step.when as ConditionRow[] | undefined, toIsColumn))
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
  const advanced = Object.fromEntries(Object.entries(doc).filter(([key]) => !CARD_KEYS.has(key)))
  const cards = doc.do.flatMap((step, order) => {
    const own = steps[order]
    const run: CardRun = {
      pipeline: doc.id,
      order,
      triggers,
      on: doc.on,
      conditions: { pipeline: pipeline.rest, step: own.rest },
      grouped: hasOr(doc.when) || hasOr(step.when as ConditionRow[] | undefined),
      judge: {
        ...(doc.whenText !== undefined ? { pipeline: doc.whenText } : {}),
        ...(step.whenText !== undefined ? { step: step.whenText as CardRun['judge']['step'] } : {}),
      },
      ...(typeof step.brief === 'string' ? { brief: step.brief } : {}),
      filters: {
        column: pipeline.field ?? own.field ?? 'item.status',
        echo: { pipeline: pipeline.echo, step: own.echo },
      },
      advanced,
    }
    return places(pipeline.columns, own.columns).map((place) => ({
      agent: String(step.agent),
      place,
      runs: [run],
    }))
  })
  return { cards }
}
