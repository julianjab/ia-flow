/**
 * El esquema de un tipo de evento, inferido de sus muestras: cada ruta que aparece en algún
 * payload, con su tipo, si falta en alguna muestra y, si son pocos, los valores vistos. Puro: no
 * guarda nada ni versiona (eso es `schemaVersions.ts`); lo que entra son payloads y lo que sale, campos.
 */
import type { SchemaField } from '@ia-flow/shared'

type FieldType = SchemaField['type']

export interface InferOptions {
  /** Cuántos valores distintos se muestran por campo; con más, se omiten. Default 8. */
  maxValues?: number
  /** Un texto más largo que esto no cuenta como valor (un body, un diff). Default 60. */
  maxValueLength?: number
  /** Hasta qué profundidad se baja en objetos anidados. Default 6. */
  maxDepth?: number
}

interface Seen {
  types: Set<FieldType>
  values: Set<string>
  tooMany: boolean
  count: number
}

function typeOf(value: unknown): FieldType {
  if (value === null) return 'null'
  if (Array.isArray(value)) return 'list'
  if (typeof value === 'object') return 'object'
  if (typeof value === 'number') return 'number'
  if (typeof value === 'boolean') return 'boolean'
  return 'string'
}

/** Si varios tipos se vieron en la misma ruta, el que no es `null` (un campo nulo a veces es el
 *  mismo campo vacío); si hay más de uno, `mixed`. */
function settle(types: Set<FieldType>): FieldType {
  const concrete = [...types].filter((type) => type !== 'null')
  if (concrete.length === 0) return 'null'
  return concrete.length === 1 ? (concrete[0] as FieldType) : 'mixed'
}

const SCALARS: ReadonlySet<FieldType> = new Set(['string', 'number', 'boolean'])
/** Los que guardan valores vistos: un `mixed` de escalares también (`42` y `"42"`). */
const VALUED: ReadonlySet<FieldType> = new Set([...SCALARS, 'mixed'])

/** Anota un valor escalar visto, hasta que son demasiados o uno es muy largo. */
function noteValue(entry: Seen, value: unknown, limits: Required<InferOptions>): void {
  if (entry.tooMany) return
  const text = String(value)
  if (text.length > limits.maxValueLength) {
    entry.tooMany = true
    return
  }
  entry.values.add(text)
  if (entry.values.size > limits.maxValues) entry.tooMany = true
}

function toField(path: string, entry: Seen, total: number): SchemaField {
  const type = settle(entry.types)
  const listValues = VALUED.has(type) && !entry.tooMany && entry.values.size > 0
  return {
    path,
    type,
    ...(listValues ? { values: [...entry.values].sort() } : {}),
    ...(entry.count < total || entry.types.has('null') ? { optional: true } : {}),
  }
}

export function inferSchema(
  payloads: readonly Record<string, unknown>[],
  options: InferOptions = {},
): SchemaField[] {
  const limits: Required<InferOptions> = {
    maxValues: options.maxValues ?? 8,
    maxValueLength: options.maxValueLength ?? 60,
    maxDepth: options.maxDepth ?? 6,
  }
  const seen = new Map<string, Seen>()

  const visit = (value: unknown, path: string, depth: number): void => {
    const type = typeOf(value)
    const entry = seen.get(path) ?? {
      types: new Set(),
      values: new Set(),
      tooMany: false,
      count: 0,
    }
    seen.set(path, entry)
    entry.types.add(type)
    entry.count++
    if (SCALARS.has(type)) noteValue(entry, value, limits)
    if (type === 'object' && depth < limits.maxDepth) {
      for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
        visit(child, `${path}.${key}`, depth + 1)
      }
    }
  }

  for (const payload of payloads) {
    for (const [key, value] of Object.entries(payload)) visit(value, key, 1)
  }

  return [...seen.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([path, entry]) => toField(path, entry, payloads.length))
}
