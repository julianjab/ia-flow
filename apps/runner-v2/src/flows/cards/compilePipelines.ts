/**
 * Las tarjetas → las pipelines del engine. Puro; el inverso de `readPipeline`.
 *
 * Las vías con pipeline vuelven a ella: un paso por `order`, la columna como la unión de las
 * tarjetas (y en el paso, si el suyo es un subconjunto), los filtros del eco y "Avanzado" tal como
 * se leyeron. Una vía nueva es una pipeline `firstMatch` por lugar × disparadores, con los filtros
 * del eco y los defaults del generador.
 */
import type { PipelineDoc } from '@ia-flow/agent-engine-definitions'
import type { AgentCard, CardPlace, CardRun, ConditionRow } from './card.js'
import { eventsOf } from './triggers.js'

export interface CompileOptions {
  /** Los campos de la card que GitHub (o el runner) edita solos: su edición es eco. */
  echoFields?: string[]
}

const ECHO_FIELDS = ['Linked pull requests', 'Reviewers', 'Sub-issues progress']
const NOT_PIPELINE = '^(?![\\s\\S]*<!-- ia-flow:)'
const NOT_BOT = '^(?!.*\\[bot\\]$)'

/** Los filtros del eco que el generador pone para los disparadores de una vía nueva. */
function defaultEcho(run: CardRun, options: CompileOptions): ConditionRow[] {
  const rows: ConditionRow[] = []
  if (run.triggers.includes('comment')) {
    rows.push(
      { field: 'action', op: 'eq', value: 'created' },
      { field: 'body', op: 'matches', value: NOT_PIPELINE },
      { field: 'author', op: 'matches', value: NOT_BOT },
    )
  }
  if (run.triggers.includes('ci')) rows.push({ field: 'action', op: 'eq', value: 'completed' })
  if (run.triggers.includes('card_edited')) {
    rows.push({ field: 'fieldName', op: 'notIn', value: options.echoFields ?? ECHO_FIELDS })
  }
  return rows
}

/** Si ya corre algo en la task: llegar a la columna interrumpe; lo que una persona dice espera
 *  en la cola sin reemplazar; el resto espera. Siempre una ejecución por task. */
function defaultAdvanced(run: CardRun): Record<string, unknown> {
  if (run.triggers.includes('arrive')) {
    return {
      exclusive: true,
      ifRunning: 'interrupt',
      interruptOn: [{ on: ['issue.status_changed'] }],
    }
  }
  const human = run.triggers.some((t) => ['comment', 'pr_review', 'labeled'].includes(t))
  return { exclusive: true, ...(human ? { ifQueued: 'keep' } : {}) }
}

interface Entry {
  agent: string
  place: CardPlace
  run: CardRun
}

const slug = (text: string) =>
  text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')

function pipelineId(entry: Entry): string {
  if (entry.run.pipeline) return entry.run.pipeline
  const where = 'column' in entry.place ? slug(entry.place.column) : 'anywhere'
  return `${where}-${[...entry.run.triggers].sort().join('-').replaceAll('_', '-')}`
}

function columnRow(field: string, columns: string[]): ConditionRow {
  return columns.length === 1
    ? { field, op: 'eq', value: columns[0] }
    : { field, op: 'in', value: columns }
}

/** Las columnas de un grupo de tarjetas; `undefined` si alguna corre en cualquiera. */
function columnsOf(entries: Entry[]): string[] | undefined {
  if (entries.some((entry) => !('column' in entry.place))) return undefined
  return [...new Set(entries.map((entry) => (entry.place as { column: string }).column))]
}

const pipelineShape = (run: CardRun) =>
  JSON.stringify([
    run.on,
    run.triggers,
    run.conditions.pipeline,
    run.judge.pipeline,
    run.filters.echo?.pipeline,
    run.advanced,
  ])

const stepShape = (entry: Entry) =>
  JSON.stringify([
    entry.agent,
    entry.run.brief,
    entry.run.conditions.step,
    entry.run.judge.step,
    entry.run.filters.echo?.step,
  ])

function groupBy<T>(items: T[], key: (item: T) => string | number): Map<string | number, T[]> {
  const groups = new Map<string | number, T[]>()
  for (const item of items) groups.set(key(item), [...(groups.get(key(item)) ?? []), item])
  return groups
}

function compileStep(
  entries: Entry[],
  pipelineColumns: string[] | undefined,
): PipelineDoc['do'][number] {
  const { agent, run } = entries[0]
  const columns = columnsOf(entries)
  const narrower =
    columns !== undefined &&
    (pipelineColumns === undefined || columns.length < pipelineColumns.length)
  const when = [
    ...(narrower ? [columnRow(run.filters.column, columns)] : []),
    ...(run.filters.echo?.step ?? []),
    ...run.conditions.step,
  ]
  return {
    agent,
    ...(when.length > 0 ? { when } : {}),
    ...(run.judge.step !== undefined ? { whenText: run.judge.step } : {}),
    ...(run.brief !== undefined ? { brief: run.brief } : {}),
  }
}

function compilePipeline(id: string, entries: Entry[], options: CompileOptions): PipelineDoc {
  const head = entries[0].run
  const odd = entries.find((entry) => pipelineShape(entry.run) !== pipelineShape(head))
  if (odd) throw new Error(`pipeline ${id}: sus tarjetas no coinciden en cuándo corre la pipeline`)
  const columns = columnsOf(entries)
  const echo = head.filters.echo?.pipeline ?? defaultEcho(head, options)
  const when = [
    ...(columns ? [columnRow(head.filters.column, columns)] : []),
    ...echo,
    ...head.conditions.pipeline,
  ]
  const steps = [...groupBy(entries, (entry) => entry.run.order).entries()]
    .sort(([a], [b]) => Number(a) - Number(b))
    .flatMap(([, sameOrder]) =>
      [...groupBy(sameOrder, stepShape).values()].map((variant) => compileStep(variant, columns)),
    )
  const { name, ...advanced } = head.pipeline ? head.advanced : defaultAdvanced(head)
  return {
    id,
    ...(name !== undefined ? { name: name as string } : {}),
    on: head.on ?? eventsOf(head.triggers),
    ...(when.length > 0 ? { when } : {}),
    ...(head.judge.pipeline !== undefined ? { whenText: head.judge.pipeline } : {}),
    ...advanced,
    ...(steps.length > 1 ? { firstMatch: true } : {}),
    do: steps,
  } as PipelineDoc
}

/** Las tarjetas → sus pipelines, en el orden en que aparecen. */
export function compilePipelines(cards: AgentCard[], options: CompileOptions = {}): PipelineDoc[] {
  const entries = cards.flatMap((card) =>
    card.runs.map((run) => ({ agent: card.agent, place: card.place, run })),
  )
  return [...groupBy(entries, pipelineId).entries()].map(([id, group]) =>
    compilePipeline(String(id), group, options),
  )
}
