/**
 * Una pipeline del lienzo → el `PipelineDoc` (y los `AgentDoc` de sus agentes) que arma el engine.
 * Puro: las condiciones que usa se expanden antes de su `when` (`savedConditions.ts`), cada paso
 * es una acción del catálogo, un `emit`, un `http`, un `log`, un `ignore` o un agente escrito en
 * la pipeline (con sus salidas), su salida «error» es el `onError` de la pipeline, y los ids
 * llevan el prefijo `canvas-` para no chocar con los de la config. Antes de armarla se resuelve
 * (`resolvedPipeline`): primero sus acciones compuestas, después su entrada (`{{input.x}}`).
 */
import type { TypeEdge } from '@ia-flow/agent-engine'
import type { AgentDoc, LimitsNode, PipelineDoc } from '@ia-flow/agent-engine-definitions'
import type {
  CanvasLeafStep,
  CanvasLimits,
  CanvasPipeline,
  CanvasStep,
  CompositeAction,
  SavedCondition,
} from '@ia-flow/shared'
import type { CanvasStore } from './CanvasStore.js'
import { mapInputs } from './canvasInputs.js'
import { allLeaves, expandComposites } from './compositeActions.js'
import { type ExpandContext, expandUses, resolveSavedRefs } from './savedConditions.js'

export const CANVAS_SOURCE = 'canvas'
export const CANVAS_ID_PREFIX = 'canvas-'

/** El id del agente que escribe el paso `index` de una pipeline del lienzo. */
export const canvasAgentId = (pipelineId: string, index: number): string =>
  `${CANVAS_ID_PREFIX}${pipelineId}-${index + 1}`

/** Un paso del lienzo como lo lee el engine. `exit` es la salida en la que corre: un `ignore`
 *  queda «ignorado por ok», «por error» o por la salida del agente. */
function leafNode(step: CanvasLeafStep, exit: string): PipelineDoc['do'][number] {
  switch (step.kind) {
    case 'http':
      return {
        http: step.url,
        method: step.method,
        ...(step.headers ? { headers: step.headers } : {}),
        ...(step.body ? { body: step.body } : {}),
        ...(step.sign ? { sign: step.sign.source } : {}),
      }
    case 'emit':
      return { emit: step.type, ...(step.payload ? { payload: step.payload } : {}) }
    case 'log':
      return { log: step.text }
    case 'ignore':
      return { ignore: exit }
    case 'composite':
      throw new Error(`la acción compuesta "${step.id}" no se expandió`)
    default:
      return {
        action: step.action,
        ...(Object.keys(step.with).length > 0 ? { with: step.with } : {}),
      }
  }
}

function stepNode(pipelineId: string, step: CanvasStep, index: number): PipelineDoc['do'][number] {
  return step.kind === 'agent' ? { agent: canvasAgentId(pipelineId, index) } : leafNode(step, 'ok')
}

/**
 * Los agentes que escriben los pasos de la pipeline: su prompt, el provider (el del paso o el del
 * runner) y una ruta por salida, con su «cuándo» como texto para el agente y sus pasos (o `end`).
 */
export function canvasAgentDocs(
  pipeline: CanvasPipeline,
  provider: string | undefined,
): AgentDoc[] {
  return pipeline.steps.flatMap((step, index) => {
    if (step.kind !== 'agent') return []
    const chosen = step.provider ?? provider
    if (!chosen) throw new Error('el agente necesita un provider y el runner no tiene ninguno')
    const routes = Object.fromEntries(
      step.exits.map((exit) => [
        exit.name,
        {
          ...(exit.when.trim() ? { when: exit.when } : {}),
          to:
            exit.steps.length > 0
              ? exit.steps.map((leaf) => leafNode(leaf, exit.name))
              : ('end' as const),
        },
      ]),
    )
    return [
      { id: canvasAgentId(pipeline.id, index), provider: chosen, prompt: step.prompt, routes },
    ]
  })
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

/** La nota de un tope de corridas sin `on_exhausted`: el engine ya marca la decisión «agotó su
 *  tope» (veredicto `exhausted`); la nota dice para qué clave. */
function exhaustedNote(key: string | undefined): string {
  return key ? `para la clave ${key}` : 'para la task'
}

/**
 * La pipeline como la arma el engine: sus acciones compuestas expandidas y, después, su entrada
 * mapeada (así el `with` de una compuesta puede decir `{{input.pais}}`). Una compuesta que no
 * existe, un parámetro sin valor o un `{{input.x}}` sin mapeo rompen la carga, diciendo cuál.
 */
export function resolvedPipeline(
  pipeline: CanvasPipeline,
  composites: readonly CompositeAction[],
): CanvasPipeline {
  return mapInputs(expandComposites(pipeline, composites))
}

/** Para el grafo de tipos: expandida si se puede; si no, sin sus compuestas (no carga igual). */
function forEdges(pipeline: CanvasPipeline, composites: readonly CompositeAction[]) {
  try {
    return expandComposites(pipeline, composites)
  } catch {
    return pipeline
  }
}

/** Cada pipeline en el grafo de tipos: lo que escucha y los `emit` de tipo fijo (sin `{{…}}`),
 *  también los de sus acciones compuestas. */
export function canvasEdges(
  pipelines: readonly CanvasPipeline[],
  composites: readonly CompositeAction[] = [],
): TypeEdge[] {
  return pipelines.map((pipeline) => ({
    pipelineId: pipeline.id,
    on: [pipeline.on],
    emits: allLeaves(forEdges(pipeline, composites)).flatMap((step) =>
      step.kind === 'emit' && !step.type.includes('{{') ? [step.type] : [],
    ),
  }))
}

/** El campo del repo en un evento crudo de GitHub (`github.*`). */
export const REPO_FIELD = 'repository.full_name'

/** Acotar a repos (T45): una fila sobre el repo del evento, o nada si es de todos. */
function repoRows(repos: readonly string[] = []) {
  return repos.length > 0 ? [{ field: REPO_FIELD, op: 'in' as const, value: [...repos] }] : []
}

export function canvasPipelineDoc(
  pipeline: CanvasPipeline,
  conditions: readonly SavedCondition[],
  context: ExpandContext,
): PipelineDoc {
  const when = resolveSavedRefs(
    [
      ...repoRows(pipeline.repos),
      ...expandUses(pipeline.uses, conditions, context),
      ...pipeline.when,
    ],
    conditions,
    context,
  )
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
                ? maxRuns.on_exhausted.map((step) => leafNode(step, 'ok'))
                : [{ log: exhaustedNote(pipeline.key) }],
          },
        }
      : {}),
    do: pipeline.steps.map((step, index) => stepNode(pipeline.id, step, index)),
    ...(pipeline.on_error.length > 0
      ? { onError: { to: pipeline.on_error.map((step) => leafNode(step, 'error')) } }
      : {}),
  }
}

/** Los topes de la org, leídos del store en cada despacho: se editan sin recargar nada. */
export function canvasLimits(store: Pick<CanvasStore, 'settings'>): () => LimitsNode | undefined {
  return () => limitsNode(store.settings().limits)
}
