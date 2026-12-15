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

/** Los tipos del menú «+ Paso», con su nombre y su ⓘ. «A la vez» y «Elige uno» se leen y se
 *  conservan pero todavía no se arman desde la App; «Hijos» no existe en el motor. */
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
]

export type NewStepKind = 'agent' | 'action' | 'emit' | 'pause'

const LABELS: Record<StepKind, string> = {
  agent: 'Agente',
  action: 'Acción',
  emit: 'Avisar',
  pause: 'Esperar',
  parallel: 'A la vez',
  choose: 'Elige uno',
  other: 'Paso',
}

export const stepLabel = (kind: StepKind) =>
  STEP_TYPES.find((t) => t.kind === kind)?.label ?? 'Paso'

/** Un paso nuevo del tipo elegido, con lo mínimo para que el motor lo acepte una vez completo. */
export function newStep(kind: NewStepKind, pauseId: string): Step {
  switch (kind) {
    case 'agent':
      return { agent: '' }
    case 'action':
      return { action: '' }
    case 'emit':
      return { emit: '' }
    case 'pause':
      return { pause: pauseId, timeout: { after: '60m' } }
  }
}

/** Los ids de pausa de una lista de pasos, también los de adentro (rutas, caminos, grupos). */
function pauseIds(list: readonly unknown[], into: Set<string>): Set<string> {
  for (const item of list) {
    if (typeof item !== 'object' || item === null) continue
    const step = item as Step
    if (typeof step.pause === 'string') into.add(step.pause)
    for (const value of Object.values(step)) if (Array.isArray(value)) pauseIds(value, into)
  }
  return into
}

/** Un id de pausa que no está en el flujo (`espera`, `espera-2`…). */
export function freshPauseId(steps: readonly Step[]): string {
  const used = pauseIds(steps, new Set())
  const idOf = (n: number) => (n === 1 ? 'espera' : `espera-${n}`)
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
