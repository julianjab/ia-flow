/**
 * Lo que necesita el editor de condiciones (`ConditionRows.vue`) para dibujar una fila
 * `campo · operador · valor`, sin saber de dónde salen los campos: el catálogo de eventos de una
 * tarjeta de flujo, el esquema de un tipo de evento del lienzo, o lo que sea. La condición es la
 * de `@ia-flow/rules`: la misma forma que el `when` del engine.
 */
import type { ConditionLeaf, ConditionOp } from '@ia-flow/rules'

/** Un campo que se puede preguntar. */
export interface ConditionField {
  /** Ruta punteada sobre el payload (`comment.body`). */
  path: string
  label: string
  type?: 'string' | 'number' | 'boolean' | 'list' | 'object' | 'null'
  /** Valores posibles: el valor se elige de una lista en vez de escribirse. */
  values?: readonly string[]
  /** Se ve en gris y no se elige. */
  off?: boolean
  /** Lo que se agrega al nombre en la lista (` — sólo en …`). */
  note?: string
  /** Por qué está apagado, debajo de la fila que lo usa. */
  offHint?: string
}

export type Leaf = ConditionLeaf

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
