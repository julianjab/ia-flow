import type { DomainEvent } from '../events/DomainEvent.js'
import { defaultFlowsOf, projectFlowsOf } from '../pipeline/DefaultFlow.js'
import type { Pipeline } from '../pipeline/Pipeline.js'
import type { Runnable } from '../pipeline/Runnable.js'
import type { ProjectDefaults } from '../routing/ExitRoutes.js'
import type { PipelineSource } from './PipelineSource.js'

/**
 * Una fuente más sus flujos implícitos: por cada agente de sus pipelines, el flujo default de cada
 * salida cuyos destinos base corren por flujo (`defaultFlowsOf`). El engine envuelve con esto a
 * cada fuente que le dan, así el planner, `explain` y un replay los ven como una pipeline más —
 * con el `id` y los `defaults` de la fuente. Los flujos de una pipeline se arman una vez por
 * objeto `Pipeline` (un mapa débil): una fuente que se edita en caliente los rehace con ella.
 */
export class DefaultFlowsSource implements PipelineSource {
  private readonly flows = new WeakMap<Pipeline, Pipeline[]>()
  /** Los del proyecto, por el conjunto de agentes que los escuchan (cambia si cambian las pipelines). */
  private project: { key: string; flows: Pipeline[] } | undefined

  constructor(private readonly source: PipelineSource) {}

  get id(): string | undefined {
    return this.source.id
  }

  get defaults(): ProjectDefaults | undefined {
    return this.source.defaults
  }

  get capabilities(): Record<string, Runnable> | undefined {
    return this.source.capabilities
  }

  explainMismatch(event: DomainEvent<any>): string | undefined {
    return this.source.explainMismatch?.(event)
  }

  async list(): Promise<Pipeline[]> {
    const declared = await this.source.list()
    return [...declared, ...this.implicit(declared)]
  }

  /** Sólo los flujos implícitos de estas pipelines (las de la fuente): los default de cada
   *  salida y los del proyecto. Síncrono, para quien ya tiene la lista (un resumen, el log). */
  implicit(declared: Pipeline[]): Pipeline[] {
    const implicit = new Map<string, Pipeline>()
    const agentIds = new Set<string>()
    for (const pipeline of declared) {
      for (const flow of this.flowsOf(pipeline)) {
        if (!implicit.has(flow.id)) implicit.set(flow.id, flow)
      }
      for (const agent of pipeline.agents) {
        if (agent.kind === 'agent' && agent.id) agentIds.add(agent.id)
      }
    }
    return [...implicit.values(), ...this.projectFlows([...agentIds].sort())]
  }

  private projectFlows(agentIds: string[]): Pipeline[] {
    const key = agentIds.join('\n')
    if (this.project?.key !== key) {
      this.project = { key, flows: projectFlowsOf(this.source.id, this.source.defaults, agentIds) }
    }
    return this.project.flows
  }

  private flowsOf(pipeline: Pipeline): Pipeline[] {
    let flows = this.flows.get(pipeline)
    if (!flows) {
      flows = defaultFlowsOf(pipeline)
      this.flows.set(pipeline, flows)
    }
    return flows
  }
}
