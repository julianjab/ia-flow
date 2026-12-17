import { redactSecrets } from '@ia-flow/telemetry'
import { Condition } from '../condition/Condition.js'
import {
  type ErrorRoute,
  type InterruptRoute,
  type ProjectDefaults,
  routeTargets,
} from '../routing/ExitRoutes.js'
import {
  defaultFlowId,
  type ImplicitFlow,
  outerRunOf,
  projectFlowId,
  runsByFlow,
} from './ExitDelegation.js'
import { agentEventType, FAILED_EXIT, INTERRUPTED_EXIT } from './ExitEvents.js'
import { Pipeline } from './Pipeline.js'
import { ERROR_STEP, type PipelineExecutionContext, Runnable, type StepError } from './Runnable.js'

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
    const outer = outerRunOf(ctx.event)?.ctx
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
 * El único paso del flujo `project-default/<fuente>/failed`: el `onError` del proyecto, como lo
 * corría la ejecución (`StepRunner.runErrorRoute`): el reporte de cierre del agente con lo que
 * da el mapper `report`, y los destinos con lo que da `input`, sin `onError` propio. Anidado en
 * la corrida que falló tiene el `Error` real y el `report` de ese agente; re-despachado más tarde
 * sólo tiene el mensaje del evento, y no reporta.
 */
export class ProjectErrorFlowStep extends Runnable {
  constructor(
    readonly sourceId: string,
    readonly route: ErrorRoute,
  ) {
    super({ id: 'default' })
  }

  async run(ctx: PipelineExecutionContext): Promise<unknown> {
    if (!ctx.runStep) {
      throw new Error(
        `${projectFlowId(this.sourceId, FAILED_EXIT)}: sólo corre dentro de su pipeline`,
      )
    }
    const outer = outerRunOf(ctx.event)
    const failed = ctx.event.payload as { error?: string; agent?: string; pipeline?: string }
    const message = failed.error ?? ''
    const error = outer?.error ?? new Error(message)
    // Re-despachado, sin la corrida que falló: `steps.error` sale del evento.
    if (!outer) {
      ctx.steps[ERROR_STEP] = {
        step: failed.agent ?? '',
        kind: 'agent',
        message: redactSecrets(message),
        pipeline: failed.pipeline ?? '',
      } satisfies StepError
    }
    const report =
      outer?.step && outer.ctx.routesFor ? outer.ctx.routesFor(outer.step)?.report?.target : null
    const as = outer ? { as: outer.ctx } : {}
    if (report && this.route.report) {
      await ctx.runStep(report, 'onError.report', { input: this.route.report(error), ...as })
    }
    for (const target of routeTargets(this.route.to)) {
      await ctx.runStep(target, 'onError', { input: this.route.input?.(error), ...as })
    }
    return { error: error.message }
  }
}

/** El único paso del flujo `project-default/<fuente>/interrupted`: el `onInterrupt` del proyecto,
 *  como lo corría la ejecución — con `steps.interruption` de la corrida interrumpida. */
export class ProjectInterruptFlowStep extends Runnable {
  constructor(
    readonly sourceId: string,
    readonly route: InterruptRoute,
  ) {
    super({ id: 'default' })
  }

  async run(ctx: PipelineExecutionContext): Promise<unknown> {
    if (!ctx.runStep) {
      throw new Error(
        `${projectFlowId(this.sourceId, INTERRUPTED_EXIT)}: sólo corre dentro de su pipeline`,
      )
    }
    const outer = outerRunOf(ctx.event)
    for (const target of routeTargets(this.route.to)) {
      await ctx.runStep(target, 'onInterrupt', outer ? { as: outer.ctx } : {})
    }
    return { ran: routeTargets(this.route.to).map((target) => target.id ?? '') }
  }
}

/**
 * Los flujos implícitos del proyecto (los `defaults` de una fuente): `onError` como un flujo
 * sobre `agent.<id>.failed` y `onInterrupt` sobre `agent.<id>.interrupted`, de cada agente de
 * sus pipelines, cuando lo que cubre al agente salió del nivel proyecto (`origin eq project`).
 * Una fuente sin `id` no los tiene: no habría cómo nombrarlos.
 */
export function projectFlowsOf(
  sourceId: string | undefined,
  defaults: ProjectDefaults | undefined,
  agentIds: readonly string[],
): Pipeline[] {
  if (!sourceId || !defaults || agentIds.length === 0) return []
  const flows: Pipeline[] = []
  const when = [new Condition({ field: 'origin', op: 'eq', value: 'project' })]
  if (defaults.onError) {
    flows.push(
      new Pipeline({
        id: projectFlowId(sourceId, FAILED_EXIT),
        on: agentIds.map((id) => agentEventType(id, FAILED_EXIT)),
        when,
        do: [new ProjectErrorFlowStep(sourceId, defaults.onError)],
        implicit: { agentId: '*', exit: FAILED_EXIT },
      }),
    )
  }
  if (defaults.onInterrupt && routeTargets(defaults.onInterrupt.to).length > 0) {
    flows.push(
      new Pipeline({
        id: projectFlowId(sourceId, INTERRUPTED_EXIT),
        on: agentIds.map((id) => agentEventType(id, INTERRUPTED_EXIT)),
        when,
        do: [new ProjectInterruptFlowStep(sourceId, defaults.onInterrupt)],
        implicit: { agentId: '*', exit: INTERRUPTED_EXIT },
      }),
    )
  }
  return flows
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
