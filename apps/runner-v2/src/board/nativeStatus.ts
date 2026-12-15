/**
 * Cómo se lee la columna de una card del board `kind: issue-status`: del Status nativo del issue
 * («repository boards» de GitHub) y, cuando varias columnas comparten ese Status, del label de
 * columna de `kind: issues` (`status:build`). Pura, sin GitHub:
 *
 *   statusMap: { Todo: Todo, Refine: In progress, Build: In progress, Review: In review }
 *
 *   Status = Todo                               →  Todo     (único: no mira labels)
 *   Status = In progress + `status:build`       →  Build    (compartido: decide el label)
 *   Status = In progress sin label de columna   →  ninguna  (ambigua)
 *   Status = Done (no está en el mapa)          →  ninguna
 */
import { type LabelScheme, statusOfLabel, statusOfLabels } from './labelScheme.js'

export interface NativeStatusScheme extends LabelScheme {
  /** Columna → Status nativo, para cada columna de `statuses`. */
  statusMap: Record<string, string>
}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

/** El Status nativo de una columna. */
export function nativeStatusOf(column: string, scheme: NativeStatusScheme): string | undefined {
  const key = Object.keys(scheme.statusMap).find((candidate) => same(candidate, column))
  return key ? scheme.statusMap[key] : undefined
}

/** Las columnas que van a un Status nativo, en el orden de `statuses`. */
export function columnsOf(native: string, scheme: NativeStatusScheme): string[] {
  return scheme.statuses.filter((column) => {
    const status = nativeStatusOf(column, scheme)
    return status !== undefined && same(status, native)
  })
}

/** Si varias columnas comparten el Status nativo de `column`: entonces la distingue su label. */
export function sharesStatus(column: string, scheme: NativeStatusScheme): boolean {
  const native = nativeStatusOf(column, scheme)
  return native !== undefined && columnsOf(native, scheme).length > 1
}

/** El nombre de un Status como lo traen la API REST y los webhooks (`{ category, id, name }`), o
 *  como string. */
export function statusName(value: unknown): string | undefined {
  if (typeof value === 'string') return value || undefined
  if (typeof value !== 'object' || value === null) return undefined
  const name = (value as { name?: unknown }).name
  return typeof name === 'string' && name ? name : undefined
}

export interface ColumnRead {
  column?: string
  /** El Status es de varias columnas y el issue no tiene el label de ninguna. */
  ambiguous?: boolean
}

/** La columna de un issue por su Status nativo y sus labels. */
export function columnOfIssue(
  native: string | undefined,
  labels: string[],
  scheme: NativeStatusScheme,
): ColumnRead {
  if (!native) return {}
  const candidates = columnsOf(native, scheme)
  if (candidates.length <= 1) return candidates[0] ? { column: candidates[0] } : {}
  // Con dos labels a la vez (un cambio a medias), el más avanzado, como en `kind: issues`.
  const own = labels.filter((label) => {
    const column = statusOfLabel(label, scheme)
    return column !== undefined && candidates.includes(column)
  })
  const column = statusOfLabels(own, scheme)
  return column ? { column } : { ambiguous: true }
}
