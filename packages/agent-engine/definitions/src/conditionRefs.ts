import {
  type ConditionCatalog,
  type ConditionRow,
  checkCatalog,
  resolveRefs,
} from '@ia-flow/agent-engine'
import type { Located, SourceDocs } from './SourceBuilder.js'

/**
 * Las condiciones con nombre de una fuente: las de su `source` y las de sus archivos de
 * condiciones, juntas. Un id repetido o un `ref` roto dentro del catálogo tiran, diciendo dónde.
 */
export function conditionCatalog(docs: SourceDocs): ConditionCatalog {
  const catalog: ConditionCatalog = {}
  const where = new Map<string, string>()
  const sources = [
    { path: docs.source.path, conditions: docs.source.doc.conditions ?? {} },
    ...(docs.conditions ?? []).map(({ path, doc }) => ({ path, conditions: doc.conditions })),
  ]
  for (const { path, conditions } of sources) {
    for (const [id, condition] of Object.entries(conditions)) {
      const previous = where.get(id)
      if (previous !== undefined) {
        throw new Error(`${path}: la condición "${id}" ya está definida en ${previous}`)
      }
      where.set(id, path)
      catalog[id] = condition as ConditionCatalog[string]
    }
  }
  try {
    checkCatalog(catalog)
  } catch (error) {
    throw new Error(`condiciones de ${docs.id}: ${(error as Error).message}`)
  }
  return catalog
}

/**
 * Los documentos con cada `{ ref: <id> }` de sus `when` reemplazado por su condición: el resto
 * del armado (y quien valide los campos de cada fila) ve un árbol sin `ref`. Un `when` hereda el
 * `on` del nodo más cercano que lo declara (la pipeline, un filtro, una rama de una pausa): una
 * condición con `on` que no lo cubre rompe la carga.
 */
export function resolveConditionRefs(docs: SourceDocs): SourceDocs {
  const catalog = conditionCatalog(docs)
  const resolve = <T>({ path, doc }: Located<T>): Located<T> => {
    try {
      return { path, doc: walk(doc, catalog, undefined) as T }
    } catch (error) {
      throw new Error(`${path}: ${(error as Error).message}`)
    }
  }
  return {
    ...docs,
    source: resolve(docs.source),
    agents: docs.agents.map(resolve),
    pipelines: docs.pipelines.map(resolve),
  }
}

const isStrings = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((item) => typeof item === 'string')

function walk(node: unknown, catalog: ConditionCatalog, events: string[] | undefined): unknown {
  if (Array.isArray(node)) return node.map((item) => walk(item, catalog, events))
  if (node === null || typeof node !== 'object') return node
  const record = node as Record<string, unknown>
  const own = isStrings(record.on) ? record.on : events
  return Object.fromEntries(
    Object.entries(record).map(([key, value]) => [
      key,
      // `guard` de un `emit`: filas como un `when`.
      (key === 'when' || key === 'guard') && Array.isArray(value)
        ? resolveRefs(value as ConditionRow[], catalog, own ? { events: own } : {})
        : walk(value, catalog, own),
    ]),
  )
}
