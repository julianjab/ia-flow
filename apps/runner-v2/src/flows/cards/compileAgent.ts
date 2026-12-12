/**
 * La tarjeta del agente → su `AgentDoc`. Puro; el inverso de `readAgent`. Una salida a mano vuelve
 * con su ruta tal cual (sólo cambia su «cuándo»); una básica, con los pasos de sus efectos.
 */
import type { AgentDoc } from '@ia-flow/agent-engine-definitions'
import type { CardAgent, CardExit, CardUse } from './card.js'
import { effectSteps } from './effects.js'

type Route = NonNullable<AgentDoc['routes']>[string]
type ActionEntry = NonNullable<AgentDoc['actions']>[number]

/** La entrada del YAML con el permiso de escribir que pide la tarjeta. */
function entryOf(
  use: CardUse,
  allowWrites: boolean,
  writes: (action: string) => boolean,
): ActionEntry {
  const entry = use.entry
  const allowed = allowWrites || (typeof entry !== 'string' && entry.allowWrite === true)
  if (!writes(use.action) || use.write === allowed) return entry
  const { allowWrite: _allowWrite, ...rest } = typeof entry === 'string' ? { action: entry } : entry
  const object = use.write && !allowWrites ? { ...rest, allowWrite: true } : rest
  return Object.keys(object).length === 1 ? object.action : object
}

function routeOf(exit: CardExit): Route {
  if (exit.route) {
    const { when: _when, ...route } = exit.route
    return { ...(exit.when !== undefined ? { when: exit.when } : {}), ...route }
  }
  const steps = effectSteps(exit.effects)
  return {
    ...(exit.when !== undefined ? { when: exit.when } : {}),
    ...(steps.length > 0 ? { to: steps.length === 1 ? steps[0] : steps } : {}),
  } as Route
}

/** `provider`: el de la organización, para el agente que no dice dónde corre. */
export function compileAgent(
  agent: CardAgent,
  writes: (action: string) => boolean,
  provider?: string,
): AgentDoc {
  // `allowWrites` habilita todas: si la tarjeta apaga una que escribe, deja de valer y cada una
  // que sigue escribiendo lleva su `allowWrite`.
  const allowWrites =
    agent.allowWrites === true && agent.uses.every((use) => !writes(use.action) || use.write)
  const keepFlag = agent.allowWrites !== undefined && allowWrites === (agent.allowWrites === true)
  const inherits = !agent.where.provider && !agent.where.providers && provider !== undefined
  return {
    id: agent.id,
    ...(inherits ? { provider } : {}),
    ...agent.where,
    prompt: agent.prompt,
    ...(keepFlag ? { allowWrites: agent.allowWrites } : {}),
    ...(agent.uses.length > 0
      ? { actions: agent.uses.map((use) => entryOf(use, allowWrites, writes)) }
      : {}),
    ...(agent.exits.length > 0
      ? { routes: Object.fromEntries(agent.exits.map((exit) => [exit.name, routeOf(exit)])) }
      : {}),
    ...agent.advanced,
  } as AgentDoc
}
