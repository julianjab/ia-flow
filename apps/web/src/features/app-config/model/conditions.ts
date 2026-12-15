// 4b · Sólo si, puro: las filas del `when` de un flujo (YAML v3) ↔ el árbol que dibuja la App.
//
// La App muestra un grupo raíz con **Todas / Alguna** y **No**, y adentro filas (campo · comparación
// · valores), grupos anidados y condiciones guardadas (`ref`). En el YAML eso es:
//
//   Todas            → las filas tal cual            [a, b]
//   Alguna           → una fila `any`                [{ any: [a, b] }]
//   No (Todas)       → una fila `not` con un `all`   [{ not: { all: [a, b] } }]
//   No (Alguna)      → una fila `not` con un `any`   [{ not: { any: [a, b] } }]
//
// Varios valores en «es» son `in` (y en «no es», `notIn`). Lo que la App no sabe dibujar (una fila
// con `logic: or` mezclada, `valueFrom`) queda como `raw`: se muestra con «Ver por dentro» y se
// guarda tal cual, para que abrir y guardar una regla nunca cambie lo que no se tocó.

export type GroupMode = 'all' | 'any'

export interface LeafNode {
  kind: 'leaf'
  field: string
  /** La comparación como la elige la persona: `in`/`notIn` se ven como `eq`/`neq` con varios. */
  op: string
  values: unknown[]
}

export interface GroupNode {
  kind: 'group'
  mode: GroupMode
  negate: boolean
  items: CondNode[]
}

export interface RefNode {
  kind: 'ref'
  id: string
  negate: boolean
}

export interface RawNode {
  kind: 'raw'
  row: unknown
}

export type CondNode = LeafNode | GroupNode | RefNode | RawNode

/** Las comparaciones que no llevan valor. */
export const UNARY_OPS: ReadonlySet<string> = new Set(['exists', 'notExists'])

type Row = Record<string, unknown>

const isRecord = (value: unknown): value is Row =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** Una fila con `logic: or` cambia cómo se pliegan sus vecinas: la App no la parte. */
const hasOr = (row: unknown) => isRecord(row) && row.logic === 'or'

/** Una fila sin su `logic: and` (el default): así se compara y se reescribe igual. */
function withoutAnd(row: Row): Row {
  if (row.logic !== 'and') return row
  const { logic: _, ...rest } = row
  return rest
}

function leafOf(row: Row): CondNode {
  const { field, op, value, valueFrom, logic, ...rest } = row
  if (typeof field !== 'string' || typeof op !== 'string' || valueFrom !== undefined)
    return raw(row)
  if (Object.keys(rest).length > 0) return raw(row)
  if (logic !== undefined && logic !== 'and') return raw(row)
  if (op === 'in' || op === 'notIn') {
    return Array.isArray(value)
      ? { kind: 'leaf', field, op: op === 'in' ? 'eq' : 'neq', values: value }
      : raw(row)
  }
  return { kind: 'leaf', field, op, values: value === undefined ? [] : [value] }
}

const raw = (row: unknown): RawNode => ({ kind: 'raw', row })

function groupOf(mode: GroupMode, rows: unknown, negate: boolean, original: Row): CondNode {
  if (!Array.isArray(rows) || rows.some(hasOr)) return raw(original)
  return { kind: 'group', mode, negate, items: rows.map((r) => nodeOf(r)) }
}

/** Un `not`: la App lo dibuja como el interruptor No de una guardada o de un grupo. */
function negatedOf(inner: CondNode, original: unknown): CondNode {
  if (inner.kind === 'ref' && !inner.negate) return { ...inner, negate: true }
  if (inner.kind === 'group' && !inner.negate) return { ...inner, negate: true }
  if (inner.kind === 'leaf') return { kind: 'group', mode: 'all', negate: true, items: [inner] }
  return raw(original)
}

/** Una fila de una sola clave (`all`, `any`, `ref`, `not`). */
function wrapperOf(row: Row, original: Row): CondNode {
  if ('all' in row) return groupOf('all', row.all, false, original)
  if ('any' in row) return groupOf('any', row.any, false, original)
  if (typeof row.ref === 'string') return { kind: 'ref', id: row.ref, negate: false }
  if ('not' in row) return negatedOf(nodeOf(row.not), original)
  return raw(original)
}

/** Una fila del YAML como nodo de la App. */
export function nodeOf(input: unknown): CondNode {
  if (!isRecord(input)) return raw(input)
  const row = withoutAnd(input)
  if (row.logic !== undefined) return raw(input)
  if ('field' in row) return leafOf(row)
  return Object.keys(row).length === 1 ? wrapperOf(row, input) : raw(input)
}

/** El `when` de un flujo como el grupo raíz de «Sólo si». */
export function rootOf(rows: readonly unknown[] | undefined): GroupNode {
  const list = rows ?? []
  if (list.length === 1) {
    const only = nodeOf(list[0])
    if (only.kind === 'group' && (only.mode === 'any' || only.negate)) return only
  }
  if (list.some(hasOr)) return { kind: 'group', mode: 'all', negate: false, items: list.map(raw) }
  return { kind: 'group', mode: 'all', negate: false, items: list.map((r) => nodeOf(r)) }
}

function leafRow(node: LeafNode): Row {
  const base = { field: node.field }
  if (UNARY_OPS.has(node.op)) return { ...base, op: node.op }
  if (node.values.length > 1 && (node.op === 'eq' || node.op === 'neq')) {
    return { ...base, op: node.op === 'eq' ? 'in' : 'notIn', value: node.values }
  }
  return { ...base, op: node.op, value: node.values[0] }
}

/** Un nodo de la App como fila del YAML. */
export function rowOf(node: CondNode): unknown {
  switch (node.kind) {
    case 'raw':
      return node.row
    case 'leaf':
      return leafRow(node)
    case 'ref':
      return node.negate ? { not: { ref: node.id } } : { ref: node.id }
    case 'group': {
      const inner = { [node.mode]: node.items.map(rowOf) }
      return node.negate ? { not: inner } : inner
    }
  }
}

/** El grupo raíz como `when`; vacío, `undefined` (el flujo no lleva `when`). */
export function rowsOf(root: GroupNode): unknown[] | undefined {
  if (root.items.length === 0) return undefined
  if (root.mode === 'all' && !root.negate) return root.items.map(rowOf)
  return [rowOf(root)]
}

/**
 * «No es eco»: la fila que evita que la regla corra con lo que escribe el propio runner (su bot).
 * Mientras no haya una guardada de fábrica (ver «Dependencias del motor» del SPEC), es la misma
 * fila que usan las plantillas.
 */
export const NOT_ECHO: LeafNode = {
  kind: 'leaf',
  field: 'author',
  op: 'matches',
  values: ['^(?!.*\\[bot\\]$)'],
}

export function isNotEcho(node: CondNode): boolean {
  return (
    node.kind === 'leaf' &&
    node.field === NOT_ECHO.field &&
    node.op === NOT_ECHO.op &&
    node.values.length === 1 &&
    node.values[0] === NOT_ECHO.values[0]
  )
}

/** Lo que una condición con nombre suma a su nodo (no es parte del árbol). */
const NAMED_META = new Set(['id', 'description', 'on'])

/** Una condición con nombre (`ConditionDoc`) como el grupo raíz que edita la App. */
export function rootOfNamed(doc: Record<string, unknown>): GroupNode {
  const node = Object.fromEntries(Object.entries(doc).filter(([key]) => !NAMED_META.has(key)))
  return rootOf(Object.keys(node).length > 0 ? [node] : [])
}

/**
 * El nodo de una condición con nombre a partir del grupo raíz: una sola fila de «Todas» es esa
 * fila; si no, el grupo. `undefined` si no tiene condiciones.
 */
export function namedNodeOf(root: GroupNode): Record<string, unknown> | undefined {
  if (root.items.length === 0) return undefined
  const only =
    root.items.length === 1 && root.mode === 'all' && !root.negate ? root.items[0] : undefined
  return (only ? rowOf(only) : rowOf(root)) as Record<string, unknown>
}
