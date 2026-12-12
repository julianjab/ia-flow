/**
 * Una pipeline del lienzo → el `PipelineDoc` que arma el engine. Puro: las condiciones que usa se
 * expanden antes de su `when` (`savedConditions.ts`), cada paso es una acción del catálogo o un
 * `emit`, y el id lleva el prefijo `canvas-` para no chocar con las de la config.
 */
import type { TypeEdge } from '@ia-flow/agent-engine'
import type { LimitsNode, PipelineDoc } from '@ia-flow/agent-engine-definitions'
import type { CanvasLimits, CanvasPipeline, CanvasStep, SavedCondition } from '@ia-flow/shared'
import type { CanvasStore } from './CanvasStore.js'
import { type ExpandContext, expandUses } from './savedConditions.js'

export const CANVAS_SOURCE = 'canvas'
export const CANVAS_ID_PREFIX = 'canvas-'

function stepNode(step: CanvasStep): PipelineDoc['do'][number] {
  if (step.kind === 'emit') {
    return { emit: step.type, ...(step.payload ? { payload: step.payload } : {}) }
  }
  return { action: step.action, ...(Object.keys(step.with).length > 0 ? { with: step.with } : {}) }
}

/** Los topes del wire (snake_case) como los lee el engine; vacíos, nada. */
export function limitsNode(limits: CanvasLimits | undefined): LimitsNode | undefined {
  const node: LimitsNode = {
    ...(limits?.max_depth !== undefined ? { maxDepth: limits.max_depth } : {}),
    ...(limits?.max_cost_per_origin !== undefined
      ? { maxCostPerOrigin: limits.max_cost_per_origin }
      : {}),
  }
  return Object.keys(node).length > 0 ? node : undefined
}

/** Cada pipeline en el grafo de tipos: lo que escucha y los `emit` de tipo fijo (sin `{{…}}`). */
export function canvasEdges(pipelines: readonly CanvasPipeline[]): TypeEdge[] {
  return pipelines.map((pipeline) => ({
    pipelineId: pipeline.id,
    on: [pipeline.on],
    emits: pipeline.steps.flatMap((step) =>
      step.kind === 'emit' && !step.type.includes('{{') ? [step.type] : [],
    ),
  }))
}

export function canvasPipelineDoc(
  pipeline: CanvasPipeline,
  conditions: readonly SavedCondition[],
  context: ExpandContext,
): PipelineDoc {
  const when = [...expandUses(pipeline.uses, conditions, context), ...pipeline.when]
  const limits = limitsNode(pipeline.limits)
  return {
    id: `${CANVAS_ID_PREFIX}${pipeline.id}`,
    name: pipeline.name,
    on: [pipeline.on],
    enabled: pipeline.enabled,
    ...(when.length > 0 ? { when: when as PipelineDoc['when'] } : {}),
    ...(limits ? { limits } : {}),
    do: pipeline.steps.map(stepNode),
  }
}

/** Los topes de la org, leídos del store en cada despacho: se editan sin recargar nada. */
export function canvasLimits(store: Pick<CanvasStore, 'settings'>): () => LimitsNode | undefined {
  return () => limitsNode(store.settings().limits)
}
