/**
 * Lo que impide que una pipeline del lienzo corra, dicho antes de guardarla: se expande y se arma
 * con los catálogos del runner (con sus acciones compuestas expandidas y su entrada mapeada), como
 * lo haría la fuente `canvas`, y no puede cerrar un ciclo de tipos con las activas (`others`):
 * escuchar X y volver a emitir X. Un tope de corridas pide una clave. Vacío si carga.
 */
import { typeCycles } from '@ia-flow/agent-engine'
import {
  AgentDoc,
  type Catalogs,
  PipelineDoc,
  SourceBuilder,
} from '@ia-flow/agent-engine-definitions'
import type { CanvasPipeline, CompositeAction, SavedCondition } from '@ia-flow/shared'
import {
  CANVAS_SOURCE,
  canvasAgentDocs,
  canvasEdges,
  canvasPipelineDoc,
  resolvedPipeline,
} from './canvasDocs.js'
import type { ExpandContext } from './savedConditions.js'

export interface CanvasProblemsInput {
  pipeline: CanvasPipeline
  /** Las condiciones guardadas de la org (o las que quedarían al guardar una). */
  conditions: readonly SavedCondition[]
  context: ExpandContext
  catalogs: Catalogs
  /** Las activas: con ellas no puede cerrar un ciclo de tipos. */
  others?: readonly CanvasPipeline[]
  /** Con qué corre un agente que no elige provider. */
  provider?: string
  /** Las acciones compuestas de la org (o las que quedarían al guardar una). */
  composites?: readonly CompositeAction[]
}

export function canvasProblems({
  pipeline,
  conditions,
  context,
  catalogs,
  others = [],
  provider,
  composites = [],
}: CanvasProblemsInput): string[] {
  const cycle = typeCycles(
    canvasEdges([pipeline, ...others.filter((other) => other.id !== pipeline.id)], composites),
  ).get(pipeline.id)
  if (cycle) return [`tipo repetido en la cadena: ${cycle}`]
  // Sin agentes ni clave, la pipeline no corre como ejecución: el engine no tendría qué contar.
  if (pipeline.max_runs && !pipeline.key) return ['el tope de corridas necesita una clave']
  // El repo sale del evento crudo de GitHub: otro tipo no trae repo y no correría nunca.
  if (pipeline.repos?.length && !pipeline.on.startsWith('github.')) {
    return ['acotar a repos sólo vale para eventos de GitHub (github.*)']
  }
  try {
    const resolved = resolvedPipeline(pipeline, composites)
    const doc = PipelineDoc.parse(canvasPipelineDoc(resolved, conditions, context))
    const path = `«${pipeline.name}»`
    const agents = canvasAgentDocs(resolved, provider).map((agent) => ({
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
