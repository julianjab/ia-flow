/**
 * Una pipeline del lienzo → el `PipelineDoc` que arma el engine. Puro: las condiciones que usa se
 * expanden antes de su `when` (`savedConditions.ts`), cada paso es una acción del catálogo o un
 * `emit`, y el id lleva el prefijo `canvas-` para no chocar con las de la config.
 */
import type { PipelineDoc } from '@ia-flow/agent-engine-definitions'
import type { CanvasPipeline, CanvasStep, SavedCondition } from '@ia-flow/shared'
import { type ExpandContext, expandUses } from './savedConditions.js'

export const CANVAS_SOURCE = 'canvas'
export const CANVAS_ID_PREFIX = 'canvas-'

function stepNode(step: CanvasStep): PipelineDoc['do'][number] {
  if (step.kind === 'emit') {
    return { emit: step.type, ...(step.payload ? { payload: step.payload } : {}) }
  }
  return { action: step.action, ...(Object.keys(step.with).length > 0 ? { with: step.with } : {}) }
}

export function canvasPipelineDoc(
  pipeline: CanvasPipeline,
  conditions: readonly SavedCondition[],
  context: ExpandContext,
): PipelineDoc {
  const when = [...expandUses(pipeline.uses, conditions, context), ...pipeline.when]
  return {
    id: `${CANVAS_ID_PREFIX}${pipeline.id}`,
    name: pipeline.name,
    on: [pipeline.on],
    enabled: pipeline.enabled,
    ...(when.length > 0 ? { when: when as PipelineDoc['when'] } : {}),
    do: pipeline.steps.map(stepNode),
  }
}
