/**
 * Lo que impide que una pipeline del lienzo corra, dicho antes de guardarla: se expande y se arma
 * con los catálogos del runner, como lo haría la fuente `canvas`, y no puede cerrar un ciclo de
 * tipos con las activas (`others`): escuchar X y volver a emitir X. Un tope de corridas pide una
 * clave. Vacío si carga.
 */
import { typeCycles } from '@ia-flow/agent-engine'
import {
  AgentDoc,
  type Catalogs,
  PipelineDoc,
  SourceBuilder,
} from '@ia-flow/agent-engine-definitions'
import type { CanvasPipeline, SavedCondition } from '@ia-flow/shared'
import { CANVAS_SOURCE, canvasAgentDocs, canvasEdges, canvasPipelineDoc } from './canvasDocs.js'
import type { ExpandContext } from './savedConditions.js'

export function canvasProblems(
  pipeline: CanvasPipeline,
  conditions: readonly SavedCondition[],
  context: ExpandContext,
  catalogs: Catalogs,
  others: readonly CanvasPipeline[] = [],
  provider?: string,
): string[] {
  const cycle = typeCycles(
    canvasEdges([pipeline, ...others.filter((other) => other.id !== pipeline.id)]),
  ).get(pipeline.id)
  if (cycle) return [`tipo repetido en la cadena: ${cycle}`]
  // Sin agentes ni clave, la pipeline no corre como ejecución: el engine no tendría qué contar.
  if (pipeline.max_runs && !pipeline.key) return ['el tope de corridas necesita una clave']
  try {
    const doc = PipelineDoc.parse(canvasPipelineDoc(pipeline, conditions, context))
    const path = `«${pipeline.name}»`
    const agents = canvasAgentDocs(pipeline, provider).map((agent) => ({
      path,
      doc: AgentDoc.parse(agent),
    }))
    new SourceBuilder(catalogs).build({
      id: CANVAS_SOURCE,
      source: { path: 'lienzo', doc: {} },
      agents,
      pipelines: [{ path, doc }],
    })
    return []
  } catch (err) {
    return [(err as Error).message]
  }
}
