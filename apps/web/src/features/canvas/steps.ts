/**
 * Lo puro de los pasos del lienzo (`StepList`, `AgentStep`, `EmitsPicker`, `CompositeEditor`): cómo se llama cada
 * tipo, cómo nace vacío, qué se lee en su cabecera y qué tipos de evento emiten.
 */
import type {
  CanvasAgentExit,
  CanvasEmit,
  CanvasLeafStep,
  CanvasStep,
  CompositeStep,
} from '@ia-flow/shared'

export type StepKind = CanvasStep['kind']

export const KINDS: Record<StepKind, { chip: string; menu: string }> = {
  action: { chip: 'acción', menu: 'Cambiar a una acción' },
  agent: { chip: 'agente', menu: 'Cambiar a un agente' },
  http: { chip: 'http', menu: 'Cambiar a un request HTTP' },
  emit: { chip: 'emitir', menu: 'Cambiar a emitir un evento' },
  log: { chip: 'anotar', menu: 'Cambiar a anotar en el log' },
  ignore: { chip: 'ignorar', menu: 'Cambiar a ignorar' },
  composite: { chip: 'compuesta', menu: 'Cambiar a una acción compuesta' },
}

/** Los tipos que se ofrecen: en modo hoja (`on_error`, salidas de un agente), sin agente; la
 *  acción compuesta, sólo si la instalación tiene alguna (y nunca dentro de otra compuesta). */
export const kindsFor = (leaf: boolean, composite = false): StepKind[] =>
  (Object.keys(KINDS) as StepKind[]).filter(
    (kind) => (!leaf || kind !== 'agent') && (composite || kind !== 'composite'),
  )

/** Una salida nueva de un agente: sin nombre ni pasos, hasta que se completen. */
export const blankExit = (): CanvasAgentExit => ({ name: '', when: '', steps: [] })

/** Un paso nuevo nace vacío: la acción (o el tipo, el texto, la URL, el prompt) la elige quien lo
 *  agrega, nunca la primera de la lista (T40). Un agente nace con una salida. */
export function blank(kind: StepKind): CanvasStep {
  if (kind === 'action') return { kind, action: '', with: {} }
  if (kind === 'emit') return { kind, type: '' }
  if (kind === 'log') return { kind, text: '' }
  if (kind === 'http') return { kind, url: '', method: 'POST' }
  if (kind === 'agent') return { kind, prompt: '', exits: [blankExit()] }
  if (kind === 'composite') return { kind, id: '', with: {} }
  return { kind }
}

/** Lo que se lee en la cabecera del paso. */
export function title(step: CanvasStep, exit: 'ok' | 'error'): string {
  if (step.kind === 'action') return step.action
  if (step.kind === 'emit') return step.type
  if (step.kind === 'log') return step.text
  if (step.kind === 'http') return step.url ? `${step.method} ${step.url}` : ''
  if (step.kind === 'agent') return step.exits.map((e) => e.name || '…').join(' · ')
  if (step.kind === 'composite') return step.id
  return `ignorado por ${exit}`
}

/** Los pasos de una lista en modo hoja: lo que no es un agente (el contrato no lo admite ahí). */
export const leafSteps = (steps: readonly CanvasStep[]): CanvasLeafStep[] =>
  steps.filter((step): step is CanvasLeafStep => step.kind !== 'agent')

/** Los tipos que emiten los pasos, también dentro de las salidas de un agente, sin repetir. */
export function emittedTypes(steps: readonly CanvasStep[]): string[] {
  const out = new Set<string>()
  const walk = (list: readonly CanvasStep[]) => {
    for (const step of list) {
      if (step.kind === 'emit' && step.type.trim()) out.add(step.type.trim())
      if (step.kind === 'agent') for (const exit of step.exits) walk(exit.steps)
    }
  }
  walk(steps)
  return [...out]
}

/** Los tipos que se emiten y la pipeline no declara: lo que «emite» sugiere declarar. */
export function undeclared(steps: readonly CanvasStep[], emits: readonly CanvasEmit[]): string[] {
  const declared = new Set(emits.map((emit) => emit.type))
  return emittedTypes(steps).filter((type) => !declared.has(type))
}

/** «emite: acme.lead.qualified ▸», en una línea. */
export function emitsText(emits: readonly CanvasEmit[]): string {
  if (!emits.length) return 'nada declarado'
  return emits.map((emit) => emit.type || '…').join(', ')
}

export const EXIT_NAME = /^[a-z][a-z0-9_]*$/

/** Por qué el nombre de una salida no sirve, o null. */
export function exitNameError(exits: readonly CanvasAgentExit[], index: number): string | null {
  const name = exits[index]?.name ?? ''
  if (!name) return null
  if (!EXIT_NAME.test(name)) return 'Minúsculas, dígitos y _; empieza con una letra.'
  if (exits.findIndex((exit) => exit.name === name) !== index)
    return 'Ya hay una salida con ese nombre.'
  return null
}

/** Los pasos de una acción compuesta: lo que no es un agente ni otra compuesta. */
export const compositeSteps = (steps: readonly CanvasStep[]): CompositeStep[] =>
  steps.filter((step): step is CompositeStep => step.kind !== 'agent' && step.kind !== 'composite')
