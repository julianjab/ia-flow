/** La copia que edita `CanvasEditor`: una pipeline del lienzo sin lo que pone el runner. */
import type { ConditionRow } from '@ia-flow/rules'
import type {
  CanvasPipeline,
  CanvasPipelineInput,
  CanvasStep,
  SavedCondition,
} from '@ia-flow/shared'
import { EXIT_NAME } from '@/features/canvas/steps'

export type CanvasDraft = Pick<
  CanvasPipeline,
  | 'name'
  | 'on'
  | 'uses'
  | 'when'
  | 'steps'
  | 'on_error'
  | 'emits'
  | 'enabled'
  | 'limits'
  | 'key'
  | 'max_runs'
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
    emits: [],
    enabled: false,
  }
}

export function toDraft(pipeline: CanvasPipeline): CanvasDraft {
  const { name, on, uses, when, steps, enabled, limits, key, max_runs } = pipeline
  // Un runner de antes de la salida «error» (o de `emits`) no la manda.
  const on_error = pipeline.on_error ?? []
  const emits = pipeline.emits ?? []
  // JSON y no structuredClone: lo que llega de un ref es un Proxy, que structuredClone rechaza.
  return JSON.parse(
    JSON.stringify({
      name,
      on,
      uses,
      when,
      steps,
      on_error,
      emits,
      enabled,
      limits,
      key,
      max_runs,
    }),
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
  if (draft.emits.some((emit) => !emit.type.trim())) out.push('tipo de un evento que emite')
  if (draft.emits.some((emit) => emit.fields.some((field) => !field.path.trim())))
    out.push('ruta de un campo que emite')
  return out
}

/** Lo que le falta a un paso recién agregado (nace vacío, ver `steps.blank`). */
function stepGap(step: CanvasStep, where: string): string[] {
  if (step.kind === 'action' && !step.action) return [`acción ${where}`]
  if (step.kind === 'emit' && !step.type.trim()) return [`tipo ${where}`]
  if (step.kind === 'log' && !step.text.trim()) return [`texto ${where}`]
  if (step.kind === 'http' && !step.url.trim()) return [`URL ${where}`]
  if (step.kind === 'agent') return agentGap(step, where)
  return []
}

function agentGap(step: Extract<CanvasStep, { kind: 'agent' }>, where: string): string[] {
  const out: string[] = []
  if (!step.prompt.trim()) out.push(`prompt ${where}`)
  if (!step.exits.length) out.push(`una salida ${where}`)
  const names = new Set<string>()
  step.exits.forEach((exit, n) => {
    const label = `de la salida ${exit.name || n + 1} ${where}`
    if (!exit.name) out.push(`nombre de la salida ${n + 1} ${where}`)
    else if (!EXIT_NAME.test(exit.name) || names.has(exit.name)) out.push(`nombre válido ${label}`)
    names.add(exit.name)
    out.push(...exit.steps.flatMap((inner, i) => stepGap(inner, `del paso ${i + 1} ${label}`)))
  })
  return out
}

/** Una condición (o una de su grupo) sin campo: nace así hasta que se elige. */
function lacksField(row: ConditionRow): boolean {
  if ('field' in row) return !row.field
  return [...(row.all ?? []), ...(row.any ?? [])].some(lacksField)
}

export function toInput(draft: CanvasDraft): CanvasPipelineInput {
  return { ...draft, name: draft.name.trim() }
}
