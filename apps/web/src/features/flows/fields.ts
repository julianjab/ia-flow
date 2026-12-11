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
import {
  type ConditionField,
  type Leaf,
  OP_LABELS,
  takesValue,
  valueText,
} from '@/ui/conditionRows'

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

export type { Leaf } from '@/ui/conditionRows'
export { OP_LABELS, opsFor, parseValue, takesValue, valueText } from '@/ui/conditionRows'

/** Los campos de una tarjeta como los pide el editor de condiciones (`ui/ConditionRows.vue`):
 *  lo que sólo traen algunos disparadores lo dice al lado, y lo apagado dice por qué. */
export function conditionFields(fields: readonly FieldOption[]): ConditionField[] {
  return fields.map((field) => ({
    path: field.path,
    label: field.label,
    type: field.type,
    ...(field.values ? { values: field.values } : {}),
    off: field.off,
    note: field.off
      ? ` — ${NEEDS_SIGNAL.toLowerCase()}`
      : field.only
        ? ` — sólo en ${field.only.join(', ')}`
        : '',
    offHint: `${NEEDS_SIGNAL}: este campo no llega.`,
  }))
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
