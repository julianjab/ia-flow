/**
 * Un agente del engine → lo que su tarjeta muestra de él: dónde corre, qué puede usar y sus
 * salidas. Puro. Lo que no entra en las cinco secciones queda en "Avanzado" (se conserva tal cual)
 * y una salida que no es básica (una pausa, un efecto con condición) se marca a mano y guarda su
 * ruta.
 */
import type { AgentDoc } from '@ia-flow/agent-engine-definitions'
import type { CardAgent, CardExit } from './card.js'
import { readEffects } from './effects.js'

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

type Route = NonNullable<AgentDoc['routes']>[string]

function exitOf(name: string, route: Route): CardExit {
  const { effects, manual } = readEffects(route.to)
  const reasons = route.report !== undefined ? [...manual, 'un reporte propio'] : manual
  return {
    name,
    ...(route.when !== undefined ? { when: route.when } : {}),
    effects,
    ...(reasons.length > 0 ? { manual: reasons.join('; '), route } : {}),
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
      entry,
    }
  })
  const where = Object.fromEntries(
    (['provider', 'providers', 'providerConfig'] as const)
      .filter((key) => doc[key] !== undefined)
      .map((key) => [key, doc[key]]),
  )
  return {
    id: doc.id,
    prompt: doc.prompt,
    runsWhere: runsWhere(doc),
    where,
    ...(doc.allowWrites !== undefined ? { allowWrites: doc.allowWrites } : {}),
    uses,
    exits: Object.entries(doc.routes ?? {}).map(([name, route]) => exitOf(name, route)),
    advanced: Object.fromEntries(Object.entries(doc).filter(([key]) => !CARD_KEYS.has(key))),
  }
}
