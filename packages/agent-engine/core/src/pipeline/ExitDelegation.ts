import type { DomainEvent } from '../events/DomainEvent.js'
import type { ResolvedExit } from '../routing/ExitRoutes.js'
import type { PipelineExecutionContext, Runnable } from './Runnable.js'

/** Prefijo del id de los flujos implícitos: `agent-default/<agente>/<salida>`. */
export const DEFAULT_FLOW_PREFIX = 'agent-default/'

export const defaultFlowId = (agentId: string, exit: string): string =>
  `${DEFAULT_FLOW_PREFIX}${agentId}/${exit}`

/** De qué agente y salida es un flujo implícito (`Pipeline.implicit`). */
export interface ImplicitFlow {
  agentId: string
  exit: string
}

/**
 * Si los destinos base de `exit` (los que trae el agente, no la pipeline) los corre su flujo
 * default en vez de la ejecución. Sólo cuando la pipeline no la reclamó (`origin: 'agent'`), hay
 * algo que correr, y nada de eso pausa: una pausa sólo existe dentro de una ejecución, y el flujo
 * default corre anidado en el despacho del evento de la salida. Lo que pausa se queda en la
 * ejecución, como siempre — la migración lo mueve a `outcomes`.
 */
export function delegatesToFlow(exit: ResolvedExit): boolean {
  return exit.origin === 'agent' && runsByFlow(exit.targets)
}

/** Si estos destinos base corren por flujo: hay alguno, y ninguno pausa. */
export function runsByFlow(targets: Runnable[]): boolean {
  return targets.length > 0 && !targets.some((target) => target.asResumable() !== undefined)
}

/**
 * La corrida en la que nació un evento de salida (`ExitEvents.exit`), mientras se despacha: el
 * flujo default corre sus destinos CON ese contexto —el evento que disparó la pipeline, sus
 * `steps`, su ejecución— igual que si siguieran en ella. Es un mapa débil sobre el evento: el
 * mismo objeto cruza el bus en proceso, y se olvida solo cuando el despacho termina.
 */
const outerRuns = new WeakMap<DomainEvent<any>, OuterRun>()

/** La corrida que publicó un evento de salida: su contexto y, si fue un fallo, el paso y el error
 *  (lo que los mappers del `onError` del proyecto necesitan y un evento no lleva). */
export interface OuterRun {
  ctx: PipelineExecutionContext
  step?: Runnable
  error?: Error
}

export function rememberOuterRun(event: DomainEvent<any>, run: OuterRun): void {
  outerRuns.set(event, run)
}

export function outerRunOf(event: DomainEvent<any>): OuterRun | undefined {
  return outerRuns.get(event)
}

/** Prefijo del id de los flujos implícitos del proyecto: `project-default/<fuente>/<failed|interrupted>`. */
export const PROJECT_FLOW_PREFIX = 'project-default/'

export const projectFlowId = (sourceId: string, kind: 'failed' | 'interrupted'): string =>
  `${PROJECT_FLOW_PREFIX}${sourceId}/${kind}`
