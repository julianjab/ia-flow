/**
 * Una pipeline del lienzo → el `PipelineDoc` que arma el engine. Puro: las condiciones que usa se
 * expanden antes de su `when` (`savedConditions.ts`), cada paso es una acción del catálogo, un
 * `emit`, un `log` o un `ignore`, su salida «error» es el `onError` de la pipeline, y el id lleva
 * el prefijo `canvas-` para no chocar con las de la config.
 */
import type { TypeEdge } from '@ia-flow/agent-engine'
import type { LimitsNode, PipelineDoc } from '@ia-flow/agent-engine-definitions'
import type { CanvasLimits, CanvasPipeline, CanvasStep, SavedCondition } from '@ia-flow/shared'
import type { CanvasStore } from './CanvasStore.js'
import { type ExpandContext, expandUses } from './savedConditions.js'

export const CANVAS_SOURCE = 'canvas'
export const CANVAS_ID_PREFIX = 'canvas-'

/** Un paso del lienzo como lo lee el engine. `exit` es la salida en la que corre: un `ignore`
 *  queda «ignorado por ok» o «por error». */
function stepNode(step: CanvasStep, exit: 'ok' | 'error'): PipelineDoc['do'][number] {
  switch (step.kind) {
    case 'emit':
      return { emit: step.type, ...(step.payload ? { payload: step.payload } : {}) }
    case 'log':
      return { log: step.text }
    case 'ignore':
      return { ignore: exit }
    default:
      return {
        action: step.action,
        ...(Object.keys(step.with).length > 0 ? { with: step.with } : {}),
      }
  }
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

/** La nota de un tope de corridas sin `on_exhausted`: que se vea en «Lo que llegó» por qué no
 *  corrió. */
function exhaustedNote(max: number, key: string | undefined): string {
  const times = max === 1 ? '1 vez' : `${max} veces`
  return key ? `tope: ya corrió ${times} para ${key}` : `tope: ya corrió ${times} en esta task`
}

/** Cada pipeline en el grafo de tipos: lo que escucha y los `emit` de tipo fijo (sin `{{…}}`). */
export function canvasEdges(pipelines: readonly CanvasPipeline[]): TypeEdge[] {
  return pipelines.map((pipeline) => ({
    pipelineId: pipeline.id,
    on: [pipeline.on],
    emits: [
      ...pipeline.steps,
      ...pipeline.on_error,
      ...(pipeline.max_runs?.on_exhausted ?? []),
    ].flatMap((step) => (step.kind === 'emit' && !step.type.includes('{{') ? [step.type] : [])),
  }))
}

export function canvasPipelineDoc(
  pipeline: CanvasPipeline,
  conditions: readonly SavedCondition[],
  context: ExpandContext,
): PipelineDoc {
  const when = [...expandUses(pipeline.uses, conditions, context), ...pipeline.when]
  const limits = limitsNode(pipeline.limits)
  const maxRuns = pipeline.max_runs
  return {
    id: `${CANVAS_ID_PREFIX}${pipeline.id}`,
    name: pipeline.name,
    on: [pipeline.on],
    enabled: pipeline.enabled,
    ...(when.length > 0 ? { when: when as PipelineDoc['when'] } : {}),
    ...(limits ? { limits } : {}),
    // Con clave, cada evento cuenta: `replace` juntaría dos que esperan en una sola corrida.
    ...(pipeline.key ? { key: pipeline.key, ifQueued: 'keep' as const } : {}),
    ...(maxRuns
      ? {
          maxRuns: {
            max: maxRuns.max,
            onExhausted:
              maxRuns.on_exhausted.length > 0
                ? maxRuns.on_exhausted.map((step) => stepNode(step, 'ok'))
                : [{ log: exhaustedNote(maxRuns.max, pipeline.key) }],
          },
        }
      : {}),
    do: pipeline.steps.map((step) => stepNode(step, 'ok')),
    ...(pipeline.on_error.length > 0
      ? { onError: { to: pipeline.on_error.map((step) => stepNode(step, 'error')) } }
      : {}),
  }
}

/** Los topes de la org, leídos del store en cada despacho: se editan sin recargar nada. */
export function canvasLimits(store: Pick<CanvasStore, 'settings'>): () => LimitsNode | undefined {
  return () => limitsNode(store.settings().limits)
}
