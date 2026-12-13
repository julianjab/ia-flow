import { Condition } from '../condition/Condition.js'
import { routeTargets } from '../routing/ExitRoutes.js'
import { defaultFlowId, type ImplicitFlow, outerRunOf, runsByFlow } from './ExitDelegation.js'
import { agentEventType } from './ExitEvents.js'
import { Pipeline } from './Pipeline.js'
import { type PipelineExecutionContext, Runnable } from './Runnable.js'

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
