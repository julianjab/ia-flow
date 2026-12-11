/**
 * Lo que hace una salida (`routes.<salida>.to`) ↔ sus efectos básicos. Puro y en los dos sentidos:
 * `readEffects` lee los pasos (o dice por qué no son básicos) y `effectSteps` los escribe.
 *
 * Varios efectos sobre el issue (mover, labels, un campo, cerrar) son UN `update_issue`.
 * «Entregar PR» es la forma genérica de publicar la rama, asegurar el PR y esperar el CI.
 */
import type { ExitEffect } from './card.js'

type Step = Record<string, unknown>
export type RouteStep = Step | 'end'

const ISSUE_KEYS = new Set(['status', 'addLabels', 'removeLabels', 'fields', 'state'])

const CI_EVENTS = ['check_suite', 'workflow_run']
const CI_GREEN = [{ field: 'task.ci', op: 'eq', value: 'success' }]

const moveTo = (column: string): Step => ({ action: 'update_issue', with: { status: column } })

/** Los pasos de «entregar PR y esperar el CI», pasando a `then` en verde o al vencer. */
function deliverSteps(then: string, timeout: string): Step[] {
  return [
    { action: 'publish_branch' },
    { action: 'ensure_pull_request' },
    {
      pause: 'wait-ci',
      branches: { green: { on: CI_EVENTS, when: CI_GREEN, to: moveTo(then) } },
      timeout: { after: timeout, to: moveTo(then) },
    },
  ]
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/** Si los pasos desde `index` son «entregar PR» tal como lo escribe el generador. */
function deliverAt(steps: RouteStep[], index: number): ExitEffect | undefined {
  const pause = steps[index + 2]
  if (typeof pause !== 'object' || pause.pause !== 'wait-ci') return undefined
  const timeout = pause.timeout as { after?: unknown; to?: Step } | undefined
  const then = (timeout?.to?.with as { status?: unknown } | undefined)?.status
  if (typeof then !== 'string' || typeof timeout?.after !== 'string') return undefined
  const expected = deliverSteps(then, timeout.after)
  return same(steps.slice(index, index + 3), expected)
    ? { kind: 'deliver_pr', then, timeout: timeout.after }
    : undefined
}

function issueEffects(with_: Record<string, unknown>): ExitEffect[] | string {
  const extra = Object.keys(with_).filter((key) => !ISSUE_KEYS.has(key))
  if (extra.length > 0) return `update_issue con ${extra.join(', ')}`
  if (with_.state !== undefined && with_.state !== 'closed')
    return `update_issue con state ${with_.state}`
  const add = (with_.addLabels as string[] | undefined) ?? []
  const remove = (with_.removeLabels as string[] | undefined) ?? []
  const fields = Object.entries((with_.fields ?? {}) as Record<string, unknown>)
  if (fields.some(([, value]) => typeof value !== 'string'))
    return 'update_issue con un campo que no es texto'
  return [
    ...(typeof with_.status === 'string' ? [{ kind: 'move' as const, column: with_.status }] : []),
    ...(add.length > 0 || remove.length > 0 ? [{ kind: 'labels' as const, add, remove }] : []),
    ...fields.map(([field, value]) => ({ kind: 'field' as const, field, value: value as string })),
    ...(with_.state === 'closed' ? [{ kind: 'close' as const }] : []),
  ]
}

/** Un paso → sus efectos, o por qué no es básico. */
function stepEffects(step: RouteStep): ExitEffect[] | string {
  if (step === 'end') return [{ kind: 'nothing' }]
  if (step.when !== undefined) return 'un efecto con condición'
  if (typeof step.agent === 'string') {
    return Object.keys(step).length === 1
      ? [{ kind: 'agent', agent: step.agent }]
      : `el paso de ${step.agent} lleva ${Object.keys(step)
          .filter((key) => key !== 'agent')
          .join(', ')}`
  }
  const keys = Object.keys(step).filter((key) => key !== 'action' && key !== 'with')
  if (typeof step.action === 'string' && keys.length > 0)
    return `${step.action} lleva ${keys.join(', ')}`
  if (step.action === 'slack_post_message') {
    return [{ kind: 'slack', ...(step.with ? { with: step.with as Record<string, unknown> } : {}) }]
  }
  if (step.action === 'update_issue')
    return issueEffects((step.with ?? {}) as Record<string, unknown>)
  return typeof step.action === 'string'
    ? `corre ${step.action}`
    : `un paso ${Object.keys(step)[0]}`
}

export interface ReadEffects {
  effects: ExitEffect[]
  /** Por qué no es básica: la salida se conserva tal cual. */
  manual: string[]
}

export function routeSteps(to: unknown): RouteStep[] {
  if (to === undefined) return []
  return (Array.isArray(to) ? to : [to]) as RouteStep[]
}

/** Sin `to`, la salida no dice qué pasa: lo pone la pipeline (`routes.<agente>`), y la tarjeta
 *  no le inventa un efecto. `to: end` es «nada». */
export function readEffects(to: unknown): ReadEffects {
  if (to === undefined) return { effects: [], manual: [] }
  const steps = routeSteps(to)
  const effects: ExitEffect[] = []
  const manual: string[] = []
  for (let index = 0; index < steps.length; index++) {
    const deliver = deliverAt(steps, index)
    if (deliver) {
      effects.push(deliver)
      index += 2
      continue
    }
    const read = stepEffects(steps[index])
    if (typeof read === 'string') manual.push(read)
    else effects.push(...read)
  }
  return {
    effects: effects.length > 0 ? effects : [{ kind: 'nothing' }],
    manual: [...new Set(manual)],
  }
}

type IssueEffect = Extract<ExitEffect, { kind: 'move' | 'labels' | 'field' | 'close' }>

const isIssueEffect = (effect: ExitEffect): effect is IssueEffect =>
  ['move', 'labels', 'field', 'close'].includes(effect.kind)

function append(with_: Record<string, unknown>, key: string, values: string[]): void {
  if (values.length > 0) with_[key] = [...((with_[key] as string[]) ?? []), ...values]
}

/** Efectos sobre el issue seguidos → un solo `update_issue`. */
function updateIssue(effects: IssueEffect[]): Step {
  const with_: Record<string, unknown> = {}
  const fields: Record<string, string> = {}
  for (const effect of effects) {
    if (effect.kind === 'move') with_.status = effect.column
    if (effect.kind === 'field') fields[effect.field] = effect.value
    if (effect.kind === 'close') with_.state = 'closed'
    if (effect.kind === 'labels') {
      append(with_, 'addLabels', effect.add)
      append(with_, 'removeLabels', effect.remove)
    }
  }
  if (Object.keys(fields).length > 0) with_.fields = fields
  return { action: 'update_issue', with: with_ }
}

const labelsOf = (effects: IssueEffect[], key: 'add' | 'remove') =>
  effects.flatMap((effect) => (effect.kind === 'labels' ? effect[key] : []))

/** Si `effect` ya no entra en el mismo `update_issue`: pisaría o contradiría lo anterior (dos
 *  mudanzas son dos cambios de estado; agregar y sacar la misma label depende del orden). */
function clashes(issue: IssueEffect[], effect: IssueEffect): boolean {
  if (effect.kind === 'labels') {
    const added = labelsOf(issue, 'add')
    const removed = labelsOf(issue, 'remove')
    return (
      effect.add.some((label) => removed.includes(label)) ||
      effect.remove.some((label) => added.includes(label))
    )
  }
  return issue.some(
    (known) =>
      known.kind === effect.kind &&
      (effect.kind !== 'field' || (known as { field: string }).field === effect.field),
  )
}

/** Los pasos de un efecto que no es sobre el issue. */
function otherSteps(effect: Exclude<ExitEffect, IssueEffect>): RouteStep[] {
  if (effect.kind === 'agent') return [{ agent: effect.agent }]
  if (effect.kind === 'slack') {
    return [{ action: 'slack_post_message', ...(effect.with ? { with: effect.with } : {}) }]
  }
  if (effect.kind === 'deliver_pr') return deliverSteps(effect.then, effect.timeout)
  return ['end']
}

/** Los efectos → los pasos de la salida. Sin efectos, ningún paso (lo pone la pipeline); «nada»
 *  es `end`, que el engine distingue de no tener destino. */
export function effectSteps(effects: ExitEffect[]): RouteStep[] {
  const steps: RouteStep[] = []
  let issue: IssueEffect[] = []
  const flush = () => {
    if (issue.length > 0) steps.push(updateIssue(issue))
    issue = []
  }
  for (const effect of effects) {
    // Sin labels que poner ni sacar no hay nada que escribir (un `update_issue` con `with: {}`).
    if (effect.kind === 'labels' && !effect.add.length && !effect.remove.length) continue
    if (isIssueEffect(effect)) {
      if (clashes(issue, effect)) flush()
      issue.push(effect)
      continue
    }
    flush()
    steps.push(...otherSteps(effect))
  }
  flush()
  return steps
}
