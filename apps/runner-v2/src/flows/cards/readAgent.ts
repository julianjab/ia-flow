/**
 * Un agente del engine → lo que su tarjeta muestra de él: dónde corre, qué puede usar y sus
 * salidas. Puro. Lo que no entra en las cinco secciones queda en "Avanzado" (se conserva tal cual)
 * y una salida que no es básica (una pausa, un efecto con condición) se marca a mano.
 */
import type { AgentDoc } from '@ia-flow/agent-engine-definitions'
import type { CardAgent, CardExit, ExitEffect } from './card.js'

/** Claves que son las cinco secciones de la tarjeta. */
const CARD_KEYS = new Set([
  'id',
  'prompt',
  'provider',
  'providers',
  'providerConfig',
  'actions',
  'allowWrites',
  'routes',
])

const ISSUE_KEYS = new Set(['status', 'addLabels', 'removeLabels'])

type Step = Record<string, unknown>

/** Lo que hace un paso de una salida, o por qué no es básico. */
function effectsOf(step: Step | 'end'): ExitEffect[] | string {
  if (step === 'end') return [{ kind: 'nothing' }]
  if (step.when !== undefined) return 'un efecto con condición'
  if (typeof step.agent === 'string') return [{ kind: 'agent', agent: step.agent }]
  if (step.action === 'slack_post_message') return [{ kind: 'slack' }]
  if (step.action !== 'update_issue') {
    return typeof step.action === 'string'
      ? `corre ${step.action}`
      : `un paso ${Object.keys(step)[0]}`
  }
  const with_ = (step.with ?? {}) as Record<string, unknown>
  const extra = Object.keys(with_).filter((key) => !ISSUE_KEYS.has(key))
  if (extra.length > 0) return `update_issue con ${extra.join(', ')}`
  const add = (with_.addLabels as string[] | undefined) ?? []
  const remove = (with_.removeLabels as string[] | undefined) ?? []
  return [
    ...(typeof with_.status === 'string' ? [{ kind: 'move' as const, column: with_.status }] : []),
    ...(add.length > 0 || remove.length > 0 ? [{ kind: 'labels' as const, add, remove }] : []),
  ]
}

function exitOf(name: string, route: { when?: string; to?: unknown }): CardExit {
  const to = route.to === undefined ? [] : Array.isArray(route.to) ? route.to : [route.to]
  const effects: ExitEffect[] = []
  const manual: string[] = []
  for (const step of to as (Step | 'end')[]) {
    const effect = effectsOf(step)
    if (typeof effect === 'string') manual.push(effect)
    else effects.push(...effect)
  }
  return {
    name,
    ...(route.when !== undefined ? { when: route.when } : {}),
    effects: effects.length > 0 ? effects : [{ kind: 'nothing' }],
    ...(manual.length > 0 ? { manual: [...new Set(manual)].join('; ') } : {}),
  }
}

function runsWhere(doc: AgentDoc): CardAgent['runsWhere'] {
  if (doc.providers?.some((p) => p.when !== undefined || p.whenText !== undefined)) {
    return 'conditional'
  }
  return doc.provider || doc.providers ? 'simple' : 'default'
}

export function readAgent(doc: AgentDoc, writes: (action: string) => boolean): CardAgent {
  const uses = (doc.actions ?? []).map((entry) => {
    const action = typeof entry === 'string' ? entry : entry.action
    const allowed = doc.allowWrites === true || (typeof entry !== 'string' && entry.allowWrite)
    return {
      action,
      write: writes(action) && allowed === true,
      configured:
        typeof entry !== 'string' && (entry.with !== undefined || entry.options !== undefined),
    }
  })
  return {
    id: doc.id,
    runsWhere: runsWhere(doc),
    uses,
    exits: Object.entries(doc.routes ?? {}).map(([name, route]) => exitOf(name, route)),
    advanced: Object.keys(doc).filter((key) => !CARD_KEYS.has(key)),
  }
}
