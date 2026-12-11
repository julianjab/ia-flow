/**
 * Cuándo dos definiciones significan lo mismo para el engine, aunque el YAML difiera: la forma
 * normal de una pipeline y de un agente. Puro. Es la vara de `compile(read(x)) ≡ x`.
 *
 * - Pipeline: el `when` efectivo de cada paso (el de la pipeline y el suyo; el planner no arranca
 *   una pipeline sin un paso que corra), con la columna como un conjunto; sus eventos como
 *   conjunto; `firstMatch` sólo cuenta con varios pasos.
 * - Agente: una salida sin pasos es `end`; `update_issue` seguidos son uno; una acción sin
 *   config es su nombre.
 */
import type { ConditionLeaf } from '@ia-flow/agent-engine'
import type { AgentDoc, PipelineDoc } from '@ia-flow/agent-engine-definitions'
import type { ConditionRow } from './card.js'
import { canonicalRows, normalForm } from './conditions.js'
import { type RouteStep, routeSteps } from './effects.js'

function sorted(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sorted)
  if (value === null || typeof value !== 'object') return value
  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .map((key) => [key, sorted((value as Record<string, unknown>)[key])]),
  )
}

const stable = (value: unknown) => JSON.stringify(sorted(value))

function columnsOf(row: ConditionLeaf): string[] | undefined {
  if (row.field !== 'item.status' && row.field !== 'to') return undefined
  if (row.op === 'eq' && typeof row.value === 'string') return [row.value]
  if (row.op === 'in' && Array.isArray(row.value)) return row.value.map(String)
  return undefined
}

/** Las conjunciones de varios `when`, con las columnas de cada campo como un solo `in`. */
function effectiveWhen(...lists: (ConditionRow[] | undefined)[]): string[] {
  const columns = new Map<string, string[]>()
  const rest: ConditionRow[] = []
  for (const row of lists.flatMap((list) => canonicalRows(list))) {
    const own = 'field' in row ? columnsOf(row) : undefined
    if (!own) {
      rest.push(row)
      continue
    }
    const field = (row as ConditionLeaf).field
    const known = columns.get(field)
    columns.set(field, known ? known.filter((c) => own.includes(c)) : own)
  }
  const merged = [...columns].map(([field, values]) => ({
    field,
    op: 'in' as const,
    value: [...values].sort(),
  }))
  return normalForm([...merged, ...rest])
}

const CARD_KEYS = new Set(['id', 'on', 'when', 'whenText', 'do', 'firstMatch'])

export function pipelineForm(doc: PipelineDoc): string {
  return stable({
    id: doc.id,
    on: [...new Set(doc.on)].sort(),
    whenText: doc.whenText,
    firstMatch: doc.do.length > 1 ? doc.firstMatch === true : undefined,
    rest: Object.fromEntries(Object.entries(doc).filter(([key]) => !CARD_KEYS.has(key))),
    do: doc.do.map((step) => {
      const { when, ...own } = step
      return { ...own, when: effectiveWhen(doc.when, when as ConditionRow[] | undefined) }
    }),
  })
}

type Step = Record<string, unknown>

const isIssueStep = (step: RouteStep | undefined): step is Step =>
  typeof step === 'object' && step.action === 'update_issue' && step.when === undefined

/** Dos `update_issue` seguidos como uno: labels y campos se suman, el resto gana el segundo. */
function mergeIssue(first: Step, second: Step): Step {
  const a = (first.with ?? {}) as Step
  const b = (second.with ?? {}) as Step
  const merged: Step = { ...a, ...b }
  for (const key of ['addLabels', 'removeLabels']) {
    if (a[key] || b[key]) {
      merged[key] = [...((a[key] as string[]) ?? []), ...((b[key] as string[]) ?? [])]
    }
  }
  if (a.fields || b.fields) merged.fields = { ...(a.fields as object), ...(b.fields as object) }
  return { ...first, with: merged }
}

/** Los pasos de una salida, con los `update_issue` seguidos en uno y sin el `end` solo. */
function stepsForm(to: unknown): RouteStep[] {
  const steps = routeSteps(to)
  if (steps.length === 1 && steps[0] === 'end') return []
  const out: RouteStep[] = []
  for (const step of steps) {
    const last = out.at(-1)
    if (isIssueStep(step) && isIssueStep(last)) out[out.length - 1] = mergeIssue(last, step)
    else out.push(step)
  }
  return out
}

export function agentForm(doc: AgentDoc): string {
  const { actions, routes, ...rest } = doc
  return stable({
    ...rest,
    actions: (actions ?? []).map((entry) =>
      typeof entry !== 'string' && Object.keys(entry).length === 1 ? entry.action : entry,
    ),
    routes: Object.fromEntries(
      Object.entries(routes ?? {}).map(([name, route]) => [
        name,
        { ...route, to: stepsForm(route.to) },
      ]),
    ),
  })
}
