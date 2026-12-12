/** La copia que edita `CanvasEditor`: una pipeline del lienzo sin lo que pone el runner. */
import type { ConditionRow } from '@ia-flow/rules'
import type {
  CanvasPipeline,
  CanvasPipelineInput,
  CanvasStep,
  SavedCondition,
} from '@ia-flow/shared'

export type CanvasDraft = Pick<
  CanvasPipeline,
  'name' | 'on' | 'uses' | 'when' | 'steps' | 'on_error' | 'enabled' | 'limits' | 'key' | 'max_runs'
>

/** Una nueva: apagada, sin pasos y usando «No es eco» si el runner la ofrece. */
export function newDraft(conditions: readonly SavedCondition[]): CanvasDraft {
  return {
    name: '',
    on: '',
    uses: conditions.some((c) => c.id === 'not-echo') ? ['not-echo'] : [],
    when: [],
    steps: [],
    on_error: [],
    enabled: false,
  }
}

export function toDraft(pipeline: CanvasPipeline): CanvasDraft {
  const { name, on, uses, when, steps, enabled, limits, key, max_runs } = pipeline
  // Un runner de antes de la salida «error» no la manda.
  const on_error = pipeline.on_error ?? []
  // JSON y no structuredClone: lo que llega de un ref es un Proxy, que structuredClone rechaza.
  return JSON.parse(
    JSON.stringify({ name, on, uses, when, steps, on_error, enabled, limits, key, max_runs }),
  ) as CanvasDraft
}

/** Lo que falta para poder guardar, dicho como se lee en el pie. */
export function missing(draft: CanvasDraft): string[] {
  const out: string[] = []
  if (!draft.name.trim()) out.push('nombre')
  if (!draft.on) out.push('evento')
  if (!draft.steps.length) out.push('un paso')
  if (draft.when.some(lacksField)) out.push('campo de una condición')
  out.push(...draft.steps.flatMap((step, index) => stepGap(step, `del paso ${index + 1}`)))
  out.push(
    ...draft.on_error.flatMap((step, index) => stepGap(step, `del paso ${index + 1} si falla`)),
  )
  return out
}

/** Lo que le falta a un paso recién agregado (nace vacío, ver `StepList.blank`). */
function stepGap(step: CanvasStep, where: string): string[] {
  if (step.kind === 'action' && !step.action) return [`acción ${where}`]
  if (step.kind === 'emit' && !step.type.trim()) return [`tipo ${where}`]
  if (step.kind === 'log' && !step.text.trim()) return [`texto ${where}`]
  return []
}

/** Una condición (o una de su grupo) sin campo: nace así hasta que se elige. */
function lacksField(row: ConditionRow): boolean {
  if ('field' in row) return !row.field
  return [...(row.all ?? []), ...(row.any ?? [])].some(lacksField)
}

export function toInput(draft: CanvasDraft): CanvasPipelineInput {
  return { ...draft, name: draft.name.trim() }
}
