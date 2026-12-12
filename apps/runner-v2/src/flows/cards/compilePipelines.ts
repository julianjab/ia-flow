/**
 * Las tarjetas → las pipelines del engine. Puro; el inverso de `readPipeline`.
 *
 * Las vías con pipeline vuelven a ella: un paso por `order`, la columna como la unión de las
 * tarjetas (y en el paso, si el suyo es un subconjunto), los filtros del eco y "Avanzado" tal como
 * se leyeron. Una vía nueva es una pipeline `firstMatch` por lugar × disparadores, con los filtros
 * del eco y los defaults del generador.
 *
 * El engine no admite el mismo agente en dos pasos de una pipeline. Las tarjetas de un agente que
 * comparten pipeline (una por columna) y difieren sólo en sus condiciones son un paso con «alguna»
 * de ellas; si difieren en el brief o el juez, las que sobran van a una pipeline aparte.
 */
import type { PipelineDoc } from '@ia-flow/agent-engine-definitions'
import type { AgentCard, CardPlace, CardRun, ConditionRow } from './card.js'
import { eventsOf } from './triggers.js'

export interface CompileOptions {
  /** Los campos de la card que GitHub (o el runner) edita solos: su edición es eco. */
  echoFields?: string[]
  /** Dónde corre el agente que no lo dice (el provider de la organización). */
  provider?: string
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

function compileStep(entries: Entry[], pipelineColumns: string[] | undefined): Step {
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

type Step = PipelineDoc['do'][number]

/** Las tarjetas de un agente en la pipeline → su único paso. Con varias variantes (sólo difieren
 *  en sus condiciones), corre si se cumple alguna. */
function agentStep(variants: Entry[][], columns: string[] | undefined): Step {
  const steps = variants.map((variant) => compileStep(variant, columns)) as Array<
    Step & { when?: ConditionRow[] }
  >
  const [head] = steps
  if (steps.length === 1) return head
  const { when: _when, ...rest } = head
  const whens = steps.map((step) => step.when ?? [])
  if (whens.some((when) => when.length === 0)) return rest as Step
  const any = whens.map((when) => (when.length === 1 ? when[0] : { all: when }))
  return { ...rest, when: [{ any }] } as Step
}

/** Lo que hace distinto el paso de un agente más allá de sus condiciones. */
const stepKey = (entry: Entry) => JSON.stringify([entry.run.brief, entry.run.judge.step])

/** Las tarjetas de una pipeline en tandas que el engine admite: en cada una, un agente tiene un
 *  solo brief y un solo juez. La primera es la pipeline; las demás, pipelines aparte. */
function batches(entries: Entry[]): Entry[][] {
  const out: Entry[][] = []
  for (const group of groupBy(entries, (entry) => entry.agent).values()) {
    ;[...groupBy(group, stepKey).values()].forEach((variant, index) => {
      out[index] = [...(out[index] ?? []), ...variant]
    })
  }
  return out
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
  const byAgent = [...groupBy(entries, (entry) => entry.agent).values()]
  const first = (group: Entry[]) => Math.min(...group.map((entry) => entry.run.order))
  const steps = byAgent
    .map((group, index) => ({ group, index }))
    .sort((a, b) => first(a.group) - first(b.group) || a.index - b.index)
    .map(({ group }) => agentStep([...groupBy(group, stepShape).values()], columns))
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
  return [...groupBy(entries, pipelineId).entries()].flatMap(([id, group]) =>
    batches(group).map((batch, index) =>
      compilePipeline(index === 0 ? String(id) : `${id}-${index + 1}`, batch, options),
    ),
  )
}
