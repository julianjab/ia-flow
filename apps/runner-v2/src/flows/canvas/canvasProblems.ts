/**
 * Lo que impide que una pipeline del lienzo corra, dicho antes de guardarla: se expande y se arma
 * con los catálogos del runner, como lo haría la fuente `canvas`. Vacío si carga.
 */
import { type Catalogs, PipelineDoc, SourceBuilder } from '@ia-flow/agent-engine-definitions'
import type { CanvasPipeline, SavedCondition } from '@ia-flow/shared'
import { CANVAS_SOURCE, canvasPipelineDoc } from './canvasDocs.js'
import type { ExpandContext } from './savedConditions.js'

export function canvasProblems(
  pipeline: CanvasPipeline,
  conditions: readonly SavedCondition[],
  context: ExpandContext,
  catalogs: Catalogs,
): string[] {
  try {
    const doc = PipelineDoc.parse(canvasPipelineDoc(pipeline, conditions, context))
    new SourceBuilder(catalogs).build({
      id: CANVAS_SOURCE,
      source: { path: 'lienzo', doc: {} },
      agents: [],
      pipelines: [{ path: `«${pipeline.name}»`, doc }],
    })
    return []
  } catch (err) {
    return [(err as Error).message]
  }
}
