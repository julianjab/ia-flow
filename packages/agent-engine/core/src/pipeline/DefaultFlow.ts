import { Condition } from '../condition/Condition.js'
import type { DomainEvent } from '../events/DomainEvent.js'
import { type ResolvedExit, routeTargets } from '../routing/ExitRoutes.js'
import { agentEventType } from './ExitEvents.js'
import { Pipeline } from './Pipeline.js'
import { type PipelineExecutionContext, Runnable } from './Runnable.js'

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
function runsByFlow(targets: Runnable[]): boolean {
  return targets.length > 0 && !targets.some((target) => target.asResumable() !== undefined)
}

/**
 * La corrida en la que nació un evento de salida (`ExitEvents.exit`), mientras se despacha: el
 * flujo default corre sus destinos CON ese contexto —el evento que disparó la pipeline, sus
 * `steps`, su ejecución— igual que si siguieran en ella. Es un mapa débil sobre el evento: el
 * mismo objeto cruza el bus en proceso, y se olvida solo cuando el despacho termina.
 */
const outerRuns = new WeakMap<DomainEvent<any>, PipelineExecutionContext>()

export function rememberOuterRun(event: DomainEvent<any>, ctx: PipelineExecutionContext): void {
  outerRuns.set(event, ctx)
}

export function outerRunOf(event: DomainEvent<any>): PipelineExecutionContext | undefined {
  return outerRuns.get(event)
}

export interface DefaultFlowStepProps extends ImplicitFlow {
  targets: Runnable[]
}

/**
 * El único paso de un flujo implícito: corre los destinos base de la salida, en orden, con el
 * input que el modelo entregó en `submit_<salida>` (`payload.<idDestino>` del evento) y, si el
 * evento se está despachando dentro de la corrida que lo publicó, con el contexto de ESA corrida.
 * Sin ella (un evento re-despachado más tarde), corre con lo que trae el evento.
 */
export class DefaultFlowStep extends Runnable {
  readonly agentId: string
  readonly exit: string
  readonly targets: Runnable[]

  constructor(props: DefaultFlowStepProps) {
    super({ id: 'default' })
    this.agentId = props.agentId
    this.exit = props.exit
    this.targets = props.targets
  }

  async run(ctx: PipelineExecutionContext): Promise<unknown> {
    if (!ctx.runStep) {
      throw new Error(`${defaultFlowId(this.agentId, this.exit)}: sólo corre dentro de su pipeline`)
    }
    const outer = outerRunOf(ctx.event)
    const submitted = (ctx.event.payload as { payload?: Record<string, unknown> }).payload ?? {}
    for (const target of this.targets) {
      await ctx.runStep(target, `default:${this.exit}`, {
        input: target.id ? submitted[target.id] : undefined,
        handleErrors: true,
        ...(outer ? { as: outer } : {}),
      })
      if (outer?.execution?.interruption) break
    }
    return { ran: this.targets.map((target) => target.id ?? '') }
  }
}

/**
 * Los flujos implícitos de los agentes de `pipeline`: uno por salida cuyos destinos base corren
 * por flujo (`delegatesToFlow`), que escucha `agent.<id>.<salida>` cuando la pipeline que corrió
 * al agente no la reclamó (`claimed eq false`). Dos pipelines con el mismo agente dan el mismo
 * flujo (mismo id): quien los lista los deduplica.
 */
export function defaultFlowsOf(pipeline: Pipeline): Pipeline[] {
  if (pipeline.implicit) return []
  const flows: Pipeline[] = []
  for (const agent of pipeline.agents) {
    if (agent.kind !== 'agent' || !agent.id) continue
    for (const [exit, route] of Object.entries(agent.exitRoutes?.routes ?? {})) {
      const targets = routeTargets(route?.to)
      if (!runsByFlow(targets)) continue
      flows.push(
        new Pipeline({
          id: defaultFlowId(agent.id, exit),
          on: [agentEventType(agent.id, exit)],
          when: [new Condition({ field: 'claimed', op: 'eq', value: false })],
          do: [new DefaultFlowStep({ agentId: agent.id, exit, targets })],
          implicit: { agentId: agent.id, exit },
        }),
      )
    }
  }
  return flows
}
