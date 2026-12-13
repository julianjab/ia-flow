/**
 * Lo que necesita el editor de condiciones (`ConditionRows.vue`) para dibujar una fila
 * `campo · operador · valor`, sin saber de dónde salen los campos: el catálogo de eventos de una
 * tarjeta de flujo, el esquema de un tipo de evento del lienzo, o lo que sea. La condición es la
 * de `@ia-flow/rules`: la misma forma que el `when` del engine.
 */
import type { ConditionLeaf, ConditionOp } from '@ia-flow/rules'
import type { ComboOption } from '@/ui/combobox'

/** Un campo que se puede preguntar. */
export interface ConditionField {
  /** Ruta punteada sobre el payload (`comment.body`). */
  path: string
  label: string
  /** `mixed`: vino con más de un tipo; se pregunta como texto. */
  type?: 'string' | 'number' | 'boolean' | 'list' | 'object' | 'null' | 'mixed'
  /** Valores posibles: el valor se elige de una lista en vez de escribirse. */
  values?: readonly string[]
  /** Se ve en gris y no se elige. */
  off?: boolean
  /** Lo que se agrega al nombre en la lista (` — sólo en …`). */
  note?: string
  /** Por qué está apagado, debajo de la fila que lo usa. */
  offHint?: string
  /** Lo que vale, para la línea de abajo en la lista (valores, un ejemplo). */
  hint?: string
}

export type Leaf = ConditionLeaf

/** Una condición con nombre que una fila puede usar con `{ ref: id }`. */
export interface NamedOption {
  id: string
  label: string
}

/** Un campo como fila del combobox: la ruta arriba; abajo su tipo, su nombre y lo que vale. */
export function fieldOption(field: ConditionField): ComboOption {
  const named = field.label !== field.path ? field.label : undefined
  const rest = [field.off ? field.offHint : field.hint, field.note?.replace(/^ — /, '')]
    .filter(Boolean)
    .join(' · ')
  return {
    value: field.path,
    title: field.path,
    ...(field.type ? { chip: field.type } : {}),
    ...(named ? { keep: named } : {}),
    ...(rest ? { rest } : {}),
    ...(field.off ? { disabled: true } : {}),
  }
}

/** Los valores de un campo con lista cerrada (o sí/no) como filas del combobox. */
export function valueOptions(field: ConditionField | undefined): ComboOption[] {
  const values = field?.values?.length
    ? field.values
    : field?.type === 'boolean'
      ? ['true', 'false']
      : []
  return values.map((value) => ({ value, title: value === '' ? '— vacío —' : value }))
}

export const OP_LABELS: Record<ConditionOp, string> = {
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

export const takesValue = (op: ConditionOp) => op !== 'exists' && op !== 'notExists'

/** Los operadores que tienen sentido para el tipo del campo. */
export function opsFor(field: Pick<ConditionField, 'type'> | undefined): ConditionOp[] {
  switch (field?.type) {
    case 'number':
      return ['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'exists', 'notExists']
    case 'boolean':
      return ['eq', 'neq', 'exists', 'notExists']
    case 'list':
      return ['contains', 'notContains', 'exists', 'notExists']
    case 'object':
    case 'null':
      return ['exists', 'notExists']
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
export function parseValue(
  field: Pick<ConditionField, 'type'> | undefined,
  op: ConditionOp,
  text: string,
): unknown {
  // Una plantilla sola (`{{params.paises}}`) vale lo que resuelva: una lista, un número…
  if (/^\{\{[^{}]+\}\}$/.test(text.trim())) return text.trim()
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
