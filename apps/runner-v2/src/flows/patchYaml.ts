/**
 * Un archivo YAML de la config con un documento nuevo, tocando sólo lo que cambió: lo que vale lo
 * mismo que antes queda con su texto (comentarios, comillas, estilo, `${VAR}`). Puro.
 */
import { isDeepStrictEqual } from 'node:util'
import { type Document, isMap, isSeq, parseDocument, stringify } from 'yaml'

type Value = unknown
const isRecord = (value: Value): value is Record<string, Value> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

function patchMap(
  document: Document,
  path: (string | number)[],
  before: Record<string, Value>,
  after: Record<string, Value>,
): void {
  for (const key of Object.keys(before)) {
    if (!(key in after)) document.deleteIn([...path, key])
  }
  for (const [key, value] of Object.entries(after)) {
    if (key in before) patch(document, [...path, key], before[key], value)
    else document.setIn([...path, key], document.createNode(value))
  }
}

/** `path` de `document` pasa de `before` (lo que se leyó) a `after`. */
function patch(document: Document, path: (string | number)[], before: Value, after: Value): void {
  if (isDeepStrictEqual(before, after)) return
  const node = path.length ? document.getIn(path, true) : document.contents
  if (isRecord(before) && isRecord(after) && isMap(node)) {
    patchMap(document, path, before, after)
    return
  }
  if (
    Array.isArray(before) &&
    Array.isArray(after) &&
    before.length === after.length &&
    isSeq(node)
  ) {
    after.forEach((value, index) => {
      patch(document, [...path, index], before[index], value)
    })
    return
  }
  if (path.length) document.setIn(path, document.createNode(after))
  else document.contents = document.createNode(after)
}

/**
 * `raw` (el archivo como está) con `after` en lugar de `before` (lo que el runner leyó de él).
 * Sin cambios, `raw` tal cual. Si el archivo no es un solo documento sin errores, se reescribe.
 */
export function patchYaml(raw: string, before: Value, after: Value): string {
  if (isDeepStrictEqual(before, after)) return raw
  const document = parseDocument(raw)
  if (document.errors.length > 0 || !isMap(document.contents)) return stringify(after)
  patch(document, [], before, after)
  return document.toString({ flowCollectionPadding: padded(raw) })
}

/** Si el archivo escribe `[ a ]` o `[a]`: `yaml` usa un solo estilo para todo el documento, el
 *  que más usa el archivo. */
function padded(raw: string): boolean {
  const count = (pattern: RegExp) => raw.match(pattern)?.length ?? 0
  return count(/[[{] /g) >= count(/[[{][^\s\]}]/g)
}
