// 4c · Haz, puro: los pasos de un flujo (`do`) y a dónde lleva cada salida de un agente
// (`outcomes`). Un paso es un objeto del YAML v3; la App lo reconoce por su clave (`agent`,
// `action`, `emit`, `pause`, `parallel`, `choose`) y edita sólo lo que sabe dibujar: el resto de
// sus claves se conserva tal cual.

export type Step = Record<string, unknown>

export type StepKind = 'agent' | 'action' | 'emit' | 'pause' | 'parallel' | 'choose' | 'other'

const KINDS: readonly Exclude<StepKind, 'other'>[] = [
  'agent',
  'action',
  'emit',
  'pause',
  'parallel',
  'choose',
]

export function kindOf(step: Step): StepKind {
  return KINDS.find((kind) => kind in step) ?? 'other'
}

/** Los tipos del menú «+ Paso», con su nombre y su ⓘ. «Hijos» no existe en el motor. */
export const STEP_TYPES: readonly { kind: NewStepKind; label: string; hint: string }[] = [
  {
    kind: 'agent',
    label: 'Agente',
    hint: 'Un agente trabaja la tarea y, al terminar, elige una salida.',
  },
  { kind: 'action', label: 'Acción', hint: 'Comentar, mover, etiquetar… sin un agente.' },
  { kind: 'emit', label: 'Avisar', hint: 'Publica un aviso que otra regla puede tomar.' },
  {
    kind: 'pause',
    label: 'Esperar',
    hint: 'La regla se detiene hasta que llega un aviso o vence el plazo.',
  },
  {
    kind: 'parallel',
    label: 'A la vez',
    hint: 'Varios agentes al mismo tiempo; el grupo pasa si votan lo que pide.',
  },
  {
    kind: 'choose',
    label: 'Elige uno',
    hint: 'Corre sólo el primer camino cuya condición se cumple; si no, el último.',
  },
]

export type NewStepKind = 'agent' | 'action' | 'emit' | 'pause' | 'parallel' | 'choose'

const LABELS: Record<StepKind, string> = {
  agent: 'Agente',
  action: 'Acción',
  emit: 'Avisar',
  pause: 'Esperar',
  parallel: 'A la vez',
  choose: 'Elige uno',
  other: 'Paso',
}

export const stepLabel = (kind: StepKind) => LABELS[kind]

/** Un paso nuevo del tipo elegido, con lo mínimo para que el motor lo acepte una vez completo.
 *  `existing` son los pasos del flujo: los ids que lleva (una pausa, un grupo) no se repiten. */
export function newStep(kind: NewStepKind, existing: readonly unknown[]): Step {
  switch (kind) {
    case 'agent':
      return { agent: '' }
    case 'action':
      return { action: '' }
    case 'emit':
      return { emit: '' }
    case 'pause':
      return { pause: freshId(existing, 'pause', 'espera'), timeout: { after: '60m' } }
    case 'parallel':
      return {
        parallel: [{ agent: '' }, { agent: '' }],
        id: freshId(existing, 'id', 'grupo'),
        until: { all: ['done'] },
      }
    case 'choose':
      return { choose: [{ action: '', when: [] }, { action: '' }] }
  }
}

/** Los valores de `key` en lo que haya bajo `value` (pasos, rutas, caminos, grupos). */
function valuesUnder(value: unknown, key: string, into: Set<string>): Set<string> {
  if (Array.isArray(value)) for (const item of value) valuesUnder(item, key, into)
  else if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>
    if (typeof record[key] === 'string') into.add(record[key] as string)
    for (const nested of Object.values(record)) valuesUnder(nested, key, into)
  }
  return into
}

/** Un id que no está en los pasos (`espera`, `espera-2`…): el de una pausa o el de un grupo. */
export function freshId(existing: readonly unknown[], key: 'pause' | 'id', base: string): string {
  const used = valuesUnder(existing, key, new Set())
  const idOf = (n: number) => (n === 1 ? base : `${base}-${n}`)
  let n = 1
  while (used.has(idOf(n))) n++
  return idOf(n)
}

/** Lo que pasa al tomar una salida: `end`, un paso o una lista (`RouteToNode`). */
export type RouteTo = 'end' | Step | (Step | 'end')[]

/** La cadena de una salida como lista de pasos (`end` no se dibuja: es «terminar»). */
export function chainOf(route: unknown): Step[] {
  if (route === undefined || route === 'end') return []
  const list = Array.isArray(route) ? route : [route]
  return list.filter((s): s is Step => typeof s === 'object' && s !== null)
}

/** Una cadena como `outcomes.<salida>`: vacía es `end`; uno solo, el paso; si no, la lista. */
export function routeOf(chain: readonly Step[]): RouteTo {
  if (chain.length === 0) return 'end'
  return chain.length === 1 ? (chain[0] as Step) : [...chain]
}

/**
 * La clave de `outcomes` de la salida `exit` del agente `agentId`: `<agente>.<salida>` si ya
 * estaba así o si otro paso de agente del flujo la declara también; si no, `<salida>` a secas.
 */
export function outcomeKey(
  outcomes: Record<string, unknown> | undefined,
  agentSteps: number,
  agentId: string,
  exit: string,
): string {
  const qualified = `${agentId}.${exit}`
  if (outcomes && qualified in outcomes) return qualified
  if (outcomes && exit in outcomes) return exit
  return agentSteps > 1 ? qualified : exit
}

/** Cuántos pasos de agente tiene el `do` (para decidir la clave de `outcomes`). */
export const agentStepCount = (steps: readonly Step[]) =>
  steps.filter((s) => kindOf(s) === 'agent').length

/** Las cadenas de las salidas `exits` del agente `agentId`, leídas de `outcomes`. */
export function routesFor(
  outcomes: Record<string, unknown> | undefined,
  steps: readonly Step[],
  agentId: string,
  exits: readonly string[],
): Record<string, unknown> {
  const count = agentStepCount(steps)
  return Object.fromEntries(
    exits.map((exit) => [exit, outcomes?.[outcomeKey(outcomes, count, agentId, exit)]]),
  )
}

/** `outcomes` con la cadena de una salida puesta (o quitada con `undefined`); vacío, `undefined`. */
export function withRoute(
  outcomes: Record<string, unknown> | undefined,
  steps: readonly Step[],
  agentId: string,
  exit: string,
  chain: Step[] | undefined,
): Record<string, unknown> | undefined {
  const key = outcomeKey(outcomes, agentStepCount(steps), agentId, exit)
  const next = { ...(outcomes ?? {}) }
  if (chain === undefined) delete next[key]
  else next[key] = routeOf(chain)
  return Object.keys(next).length > 0 ? next : undefined
}
