import type { DomainEvent } from '../events/DomainEvent.js'
import { defaultFlowsOf } from '../pipeline/DefaultFlow.js'
import type { Pipeline } from '../pipeline/Pipeline.js'
import type { Runnable } from '../pipeline/Runnable.js'
import type { ExitDefaults } from '../routing/ExitRoutes.js'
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

  constructor(private readonly source: PipelineSource) {}

  get id(): string | undefined {
    return this.source.id
  }

  get defaults(): ExitDefaults | undefined {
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
    const implicit = new Map<string, Pipeline>()
    for (const pipeline of declared) {
      for (const flow of this.flowsOf(pipeline)) {
        if (!implicit.has(flow.id)) implicit.set(flow.id, flow)
      }
    }
    return [...declared, ...implicit.values()]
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
