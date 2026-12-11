/**
 * Lo que una tarjeta puede escuchar y preguntar, sacado del catálogo de eventos (`TASK_EVENTS`,
 * `TASK_FIELDS`): nada de eventos ni campos escritos a mano. Lo que depende de una señal del
 * intake que la organización no prendió se ofrece apagado, con su motivo.
 */
import {
  type CardCondition,
  type CardTrigger,
  type EventField,
  type EventSignal,
  TASK_EVENTS,
  TASK_FIELDS,
} from '@ia-flow/shared'

export const NEEDS_SIGNAL = 'Requiere una señal de la organización'

export interface TriggerOption {
  trigger: CardTrigger
  label: string
  off: boolean
}

export interface FieldOption extends EventField {
  off: boolean
  /** Sólo lo trae alguno de los disparadores elegidos: sus etiquetas. */
  only?: string[]
}

const on = (signal: EventSignal | undefined, signals: readonly EventSignal[]) =>
  !signal || signals.includes(signal)

/** Un disparador por cada `trigger` del catálogo, en su orden. Varios eventos del engine con el
 *  mismo disparador (el CI de un check suite o de Actions) se ofrecen como uno. */
export function triggerOptions(signals: readonly EventSignal[]): TriggerOption[] {
  const options: TriggerOption[] = []
  for (const event of TASK_EVENTS) {
    const off = !on(event.signal, signals)
    const known = options.find((option) => option.trigger === event.trigger)
    if (known) {
      known.off &&= off
      continue
    }
    options.push({ trigger: event.trigger, label: event.label.replace(/ \(.*\)$/, ''), off })
  }
  return options
}

export function triggerLabel(trigger: CardTrigger): string {
  return triggerOptions([]).find((option) => option.trigger === trigger)?.label ?? trigger
}

/** Los campos que se pueden preguntar con esos disparadores: los de sus eventos y los de toda
 *  task. Un campo que no traen todos dice cuáles sí (`only`). */
export function fieldsFor(
  triggers: readonly CardTrigger[],
  signals: readonly EventSignal[],
): FieldOption[] {
  const events = TASK_EVENTS.filter((event) => triggers.includes(event.trigger))
  const fields = new Map<string, FieldOption>()
  const owners = new Map<string, Set<CardTrigger>>()
  for (const event of events) {
    for (const field of event.fields) {
      owners.set(field.path, (owners.get(field.path) ?? new Set()).add(event.trigger))
      if (fields.has(field.path)) continue
      fields.set(field.path, {
        ...field,
        off: !on(event.signal, signals) || !on(field.signal, signals),
      })
    }
  }
  for (const [path, by] of owners) {
    const field = fields.get(path) as FieldOption
    if (by.size < new Set(triggers).size) field.only = [...by].map(triggerLabel)
  }
  for (const field of TASK_FIELDS) {
    if (!fields.has(field.path)) {
      fields.set(field.path, { ...field, off: !on(field.signal, signals) })
    }
  }
  return [...fields.values()]
}

export const OP_LABELS: Record<Leaf['op'], string> = {
  eq: 'es',
  neq: 'no es',
  exists: 'viene',
  notExists: 'no viene',
  in: 'es uno de',
  notIn: 'no es ninguno de',
  contains: 'contiene',
  notContains: 'no contiene',
  matches: 'coincide con',
  gt: 'mayor que',
  gte: 'mayor o igual que',
  lt: 'menor que',
  lte: 'menor o igual que',
}

export type Leaf = Extract<CardCondition, { field: string }>

export const takesValue = (op: Leaf['op']) => op !== 'exists' && op !== 'notExists'

/** Los operadores que tienen sentido para el tipo del campo. */
export function opsFor(field: FieldOption | undefined): Leaf['op'][] {
  switch (field?.type) {
    case 'number':
      return ['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'exists', 'notExists']
    case 'boolean':
      return ['eq', 'neq', 'exists', 'notExists']
    case 'list':
      return ['contains', 'notContains', 'exists', 'notExists']
    default:
      return [
        'eq',
        'neq',
        'in',
        'notIn',
        'contains',
        'notContains',
        'matches',
        'exists',
        'notExists',
      ]
  }
}

/** El valor como lo escribe una persona, al tipo del campo. */
export function parseValue(field: FieldOption | undefined, op: Leaf['op'], text: string): unknown {
  if (op === 'in' || op === 'notIn') {
    return text
      .split(',')
      .map((part) => part.trim())
      .filter(Boolean)
  }
  if (field?.type === 'number' && text.trim() !== '' && !Number.isNaN(Number(text))) {
    return Number(text)
  }
  if (field?.type === 'boolean') return text === 'true'
  return text
}

export function valueText(value: unknown): string {
  if (Array.isArray(value)) return value.join(', ')
  return value === undefined || value === null ? '' : String(value)
}

/** La condición en una línea, para la tarjeta cerrada. */
export function conditionText(condition: CardCondition, fields: readonly FieldOption[]): string {
  if ('all' in condition && condition.all) {
    return `(${condition.all.map((c) => conditionText(c, fields)).join(' y ')})`
  }
  if ('any' in condition && condition.any) {
    return `(${condition.any.map((c) => conditionText(c, fields)).join(' o ')})`
  }
  const leaf = condition as Leaf
  const label = fields.find((field) => field.path === leaf.field)?.label ?? leaf.field
  const value = takesValue(leaf.op) ? ` ${valueText(leaf.value)}` : ''
  return `${label} ${OP_LABELS[leaf.op]}${value}`
}

/** Lo básico de «también ante…»: un disparador y, si hace falta, la condición que lo hace útil
 *  (el CI que termina en rojo, el review que pide cambios). El resto va en «Más eventos…». */
export interface AlsoOn {
  trigger: CardTrigger
  label: string
  condition?: Leaf
}

export const ALSO_ON: readonly AlsoOn[] = [
  { trigger: 'comment', label: 'Un comentario' },
  {
    trigger: 'ci',
    label: 'Termina el CI en rojo',
    condition: { field: 'conclusion', op: 'eq', value: 'failure' },
  },
  {
    trigger: 'pr_review',
    label: 'Un review con cambios',
    condition: { field: 'state', op: 'eq', value: 'changes_requested' },
  },
  { trigger: 'labeled', label: 'Recibe un label' },
]

/** Los disparadores que no son «llega a la columna» ni los de `ALSO_ON`. */
export function moreTriggers(signals: readonly EventSignal[]): TriggerOption[] {
  const basic = new Set<CardTrigger>(['arrive', ...ALSO_ON.map((also) => also.trigger)])
  return triggerOptions(signals).filter((option) => !basic.has(option.trigger))
}
