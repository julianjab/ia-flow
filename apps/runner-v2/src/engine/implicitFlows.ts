import { DefaultFlowsSource, type Pipeline, type PipelineSource } from '@ia-flow/agent-engine'

/** Una pipeline de una fuente, y si es un flujo que arma el engine (no está en el YAML). */
export interface ListedPipeline {
  pipeline: Pipeline
  implicit: boolean
}

/**
 * Las pipelines de una fuente como las ve el engine: las declaradas y, después, sus flujos
 * implícitos (`agent-default/<id>/<salida>`, `project-default/<fuente>/…`), que el `Engine` suma
 * al envolverla con `DefaultFlowsSource`. Para lo que las lista (el resumen de la config, el log
 * de arranque): sin esto, un flujo que corre no aparece en ningún lado.
 */
export function withImplicitFlows(
  source: Pick<PipelineSource, 'id' | 'defaults'> & { list(): Pipeline[] },
): ListedPipeline[] {
  const declared = source.list()
  return [
    ...declared.map((pipeline) => ({ pipeline, implicit: false })),
    ...new DefaultFlowsSource(source)
      .implicit(declared)
      .map((pipeline) => ({ pipeline, implicit: true })),
  ]
}
