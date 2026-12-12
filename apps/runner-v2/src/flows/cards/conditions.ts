/**
 * Un `when` del engine en su forma canónica: la lista de lo que se tiene que cumplir TODO
 * (conjunciones), sin `logic`, con los «o» como grupos `any`. El pliegue de izquierda a derecha
 * (`a y b o c` = `(a y b) o c`) queda explícito: `[{ any: [{ all: [a, b] }, c] }]`. Puro.
 *
 * Es lo que la tarjeta guarda y lo que el generador escribe; `normalForm` compara dos `when` por
 * lo que significan (el orden de una conjunción o de un `any` no importa).
 */
import type { ConditionLeaf, ConditionRow } from '@ia-flow/agent-engine'

type Node = ConditionRow

const isAny = (row: Node): row is { any: Node[] } => 'any' in row && row.any !== undefined
const isAll = (row: Node): row is { all: Node[] } => 'all' in row && row.all !== undefined

function leaf(row: ConditionLeaf): ConditionLeaf {
  const { logic: _logic, ...rest } = row
  return rest
}

/** Una conjunción como un solo nodo: la fila sola, o un `all`. */
function allOf(conjuncts: Node[]): Node {
  return conjuncts.length === 1 ? conjuncts[0] : { all: conjuncts }
}

/** Un `any` sin `any` adentro: `(a o b) o c` = `a o b o c`. */
function anyOf(nodes: Node[]): Node {
  return { any: nodes.flatMap((node) => (isAny(node) ? node.any : [node])) }
}

/** Un nodo canónico, abierto en conjunciones: un `all` aporta sus filas. */
function conjunctsOf(node: Node): Node[] {
  return isAll(node) ? node.all : [node]
}

function node(row: Node): Node {
  if (isAny(row)) return anyOf(row.any.map(node))
  if (isAll(row)) return allOf(canonicalRows(row.all))
  return leaf(row as ConditionLeaf)
}

/** El `when` plegado → sus conjunciones canónicas. Lista vacía = siempre. */
export function canonicalRows(rows: readonly ConditionRow[] | undefined): ConditionRow[] {
  let conjuncts: Node[] = []
  for (const [index, row] of (rows ?? []).entries()) {
    const current = node(row)
    if (index > 0 && row.logic === 'or') {
      conjuncts = [anyOf([allOf(conjuncts), current])]
    } else {
      conjuncts.push(...conjunctsOf(current))
    }
  }
  return conjuncts
}

/** Si alguna conjunción es un grupo: escrito a mano, el `when` necesitaba paréntesis. */
export function hasGroups(rows: readonly ConditionRow[]): boolean {
  return rows.some((row) => !('field' in row))
}

function sorted(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sorted)
  if (value === null || typeof value !== 'object') return value
  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .map((key) => [key, sorted((value as Record<string, unknown>)[key])]),
  )
}

/** Un nodo canónico como texto estable: los hijos de un grupo, ordenados. */
function nodeKey(row: Node): string {
  if (isAny(row)) return `any(${row.any.map(nodeKey).sort().join('|')})`
  if (isAll(row)) return `all(${row.all.map(nodeKey).sort().join('&')})`
  return JSON.stringify(sorted(row))
}

/** Lo que significa un `when`: sus conjunciones como texto, sin orden. */
export function normalForm(rows: readonly ConditionRow[] | undefined): string[] {
  return canonicalRows(rows).map(nodeKey).sort()
}
