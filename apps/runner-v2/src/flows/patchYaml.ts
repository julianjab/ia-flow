/**
 * Un archivo YAML de la config con un documento nuevo, tocando sólo lo que cambió: lo que vale lo
 * mismo que antes queda con su texto (comentarios, comillas, estilo, `${VAR}`). Puro.
 *
 * Lo que cambió se empalma en el texto por los rangos de sus nodos (`node.range`); el resto del
 * archivo sale byte a byte, sin re-envolver ni re-ordenar. Lo que no se sabe empalmar (una colección
 * en flow, un escalar) se re-escribe entero en su lugar, con el estilo de sus valores que no
 * cambiaron. Si el empalme no da el mismo documento, el archivo sale re-escrito por `yaml`.
 */
import { isDeepStrictEqual } from 'node:util'
import {
  Document,
  isMap,
  isScalar,
  isSeq,
  type Node,
  Pair,
  parse,
  parseDocument,
  stringify,
  visit,
  type YAMLMap,
  type YAMLSeq,
} from 'yaml'
import { alignItems } from './alignItems.js'

type Value = unknown
type Path = (string | number)[]
const isRecord = (value: Value): value is Record<string, Value> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** Lo que se sabe empalmar: el caller re-escribe el nodo entero. */
class Unsupported extends Error {}

function patchMap(
  document: Document,
  path: Path,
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

/** `path` de `document` pasa de `before` (lo que se leyó) a `after`. Un escalar conserva su estilo. */
function patch(document: Document, path: Path, before: Value, after: Value): void {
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
  if (isScalar(node) && typeof node.value === typeof after && typeof after !== 'object') {
    node.value = after
    return
  }
  if (path.length) document.setIn(path, document.createNode(after))
  else document.contents = document.createNode(after)
}

/** El texto de `raw` y los empalmes sobre él, con sus posiciones en el original. */
class Splicer {
  readonly edits: { from: number; to: number; text: string }[] = []
  constructor(
    readonly raw: string,
    readonly padding: boolean,
    /** Las claves cuyas listas el archivo escribe con un ítem por línea en flow (`- { … }`). */
    readonly flowItems: ReadonlySet<string> = new Set(),
  ) {}

  lineStart(at: number): number {
    return this.raw.lastIndexOf('\n', at - 1) + 1
  }
  column(at: number): number {
    return at - this.lineStart(at)
  }
  /** Dónde termina un nodo, su comentario de cola y su salto de línea incluidos. */
  spanEnd(node: Node): number {
    const end = (node.range as [number, number, number])[1]
    if (this.raw[end - 1] === '\n') return end
    const next = this.raw.indexOf('\n', end)
    return next < 0 ? this.raw.length : next + 1
  }
  /** Dónde termina el valor de un nodo, sin su comentario de cola ni su salto de línea. */
  valueEnd(node: Node): number {
    const end = (node.range as [number, number, number])[1]
    return this.raw[end - 1] === '\n' ? end - 1 : end
  }

  /** `contents` (con lo de adentro que no cambió tal cual se leyó) como texto en `column`. */
  render(contents: Node, path: Path, before: Value, after: Value, column: number): string {
    const document = new Document()
    document.contents = contents
    patch(document, path, before, after)
    const text = document.toString({ lineWidth: 0, flowCollectionPadding: this.padding })
    return text
      .replace(/\n$/, '')
      .split('\n')
      .map((line, index) => (index === 0 || line === '' ? line : ' '.repeat(column) + line))
      .join('\n')
  }
}

/** Un nodo copiado para escribirlo en otro lugar: sin los comentarios que quedan fuera de su rango. */
function detached<T extends Node | null>(node: T): T {
  if (!node) return node
  const copy = node.clone() as Node
  copy.commentBefore = undefined
  copy.comment = undefined
  copy.spaceBefore = false
  return copy as T
}

const keyOf = (pair: Pair): string => {
  if (!isScalar(pair.key)) throw new Unsupported()
  return String(pair.key.value)
}

function splicePair(splicer: Splicer, pair: Pair, before: Value, after: Value): void {
  if (isDeepStrictEqual(before, after)) return
  const value = pair.value as Node | null
  if (isMap(value) && !value.flow && isRecord(before) && isRecord(after)) {
    spliceMap(splicer, value, before, after)
    return
  }
  if (isSeq(value) && !value.flow && Array.isArray(before) && Array.isArray(after)) {
    spliceSeq(splicer, value, before, after)
    return
  }
  const key = pair.key as Node
  const from = (key.range as [number, number, number])[0]
  const document = new Document({})
  const copy = new Pair(detached(key), detached(value))
  ;(document.contents as YAMLMap).items.push(copy)
  splicer.edits.push({
    from,
    to: splicer.valueEnd(value ?? key),
    text: splicer.render(
      document.contents as Node,
      [keyOf(pair)],
      before,
      after,
      splicer.column(from),
    ),
  })
}

/** Un par que sale, con sus líneas. */
function removePair(splicer: Splicer, pair: Pair): void {
  const start = (pair.key as Node).range?.[0] ?? 0
  // La primera clave de un ítem (`- key: …`) no ocupa su línea: el ítem se re-escribe entero.
  if (splicer.raw.slice(splicer.lineStart(start), start).trim() !== '') throw new Unsupported()
  splicer.edits.push({
    from: splicer.lineStart(start),
    to: splicer.spanEnd((pair.value as Node | null) ?? (pair.key as Node)),
    text: '',
  })
}

/** Las claves nuevas, después del último par del mapa y con la columna de sus claves. */
function insertKeys(
  splicer: Splicer,
  pairs: Pair[],
  values: Record<string, Value>,
  column: number,
) {
  const last = pairs[pairs.length - 1] as Pair
  const at = splicer.spanEnd((last.value as Node | null) ?? (last.key as Node))
  const document = new Document({})
  for (const [key, value] of Object.entries(values)) {
    const node = document.createNode(value)
    // Como sus vecinas del archivo: una lista `when` nueva, con las filas como las demás `when`.
    if (isSeq(node) && splicer.flowItems.has(key)) {
      for (const item of node.items) if (isMap(item) || isSeq(item)) item.flow = true
    }
    document.set(key, node)
  }
  const text = splicer.render(document.contents as Node, [], {}, {}, column)
  const lead = splicer.raw[at - 1] === '\n' || at === 0 ? '' : '\n'
  splicer.edits.push({ from: at, to: at, text: `${lead}${' '.repeat(column)}${text}\n` })
}

function spliceMap(
  splicer: Splicer,
  map: YAMLMap,
  before: Record<string, Value>,
  after: Record<string, Value>,
): void {
  const pairs = map.items as Pair[]
  const first = pairs[0]?.key as Node | undefined
  if (!first?.range) throw new Unsupported()
  const seen = new Set<string>()
  for (const pair of pairs) {
    const key = keyOf(pair)
    seen.add(key)
    if (key in after) splicePair(splicer, pair, before[key], after[key])
    else removePair(splicer, pair)
  }
  const added = Object.entries(after).filter(([key]) => !seen.has(key))
  if (added.length) {
    insertKeys(splicer, pairs, Object.fromEntries(added), splicer.column(first.range[0]))
  }
}

function spliceSeq(splicer: Splicer, seq: YAMLSeq, before: Value[], after: Value[]): void {
  const items = seq.items as Node[]
  if (items.length !== before.length || !items.every((item) => item?.range)) {
    throw new Unsupported()
  }
  const start = (item: Node) => (item.range as [number, number, number])[0]
  const dash = (item: Node) => {
    const line = splicer.lineStart(start(item))
    if (splicer.raw.slice(line, start(item)).trim() !== '-') throw new Unsupported()
    return line
  }
  const flow = items.some((item) => (isMap(item) || isSeq(item)) && item.flow)
  const dashColumn = splicer.raw.indexOf('-', dash(items[0] as Node)) - dash(items[0] as Node)
  const inserted = (values: Value[]) => {
    const document = new Document([])
    for (const value of values) {
      const node = document.createNode(value)
      if (flow && (isMap(node) || isSeq(node))) node.flow = true
      ;(document.contents as YAMLSeq).items.push(node)
    }
    const text = splicer.render(document.contents as Node, [], [], [], dashColumn)
    return `${' '.repeat(dashColumn)}${text}\n`
  }
  let anchor = dash(items[0] as Node)
  for (const step of alignItems(before, after)) {
    if (step.kind === 'insert') {
      splicer.edits.push({ from: anchor, to: anchor, text: inserted(step.after) })
      continue
    }
    const item = items[step.index] as Node
    if (step.kind === 'remove') {
      splicer.edits.push({ from: dash(item), to: splicer.spanEnd(item), text: '' })
    } else if (step.kind === 'change') {
      spliceItem(splicer, item, before[step.index], step.after)
    }
    anchor = splicer.spanEnd(item)
  }
}

function spliceItem(splicer: Splicer, item: Node, before: Value, after: Value): void {
  if (isMap(item) && !item.flow && isRecord(before) && isRecord(after)) {
    const inner = new Splicer(splicer.raw, splicer.padding, splicer.flowItems)
    try {
      spliceMap(inner, item, before, after)
      splicer.edits.push(...inner.edits)
      return
    } catch (error) {
      if (!(error instanceof Unsupported)) throw error
    }
  }
  const from = (item.range as [number, number, number])[0]
  splicer.edits.push({
    from,
    to: splicer.valueEnd(item),
    text: splicer.render(detached(item), [], before, after, splicer.column(from)),
  })
}

/** Los empalmes aplicados de atrás para adelante; a igual inicio, lo que borra antes que lo que inserta. */
function applied(raw: string, edits: Splicer['edits']): string {
  const ordered = [...edits].sort((a, b) => b.from - a.from || b.to - a.to)
  return ordered.reduce(
    (text, edit) => text.slice(0, edit.from) + edit.text + text.slice(edit.to),
    raw,
  )
}

/**
 * `raw` (el archivo como está) con `after` en lugar de `before` (lo que el runner leyó de él).
 * Sin cambios, `raw` tal cual. Si el archivo no es un solo documento sin errores, se reescribe.
 */
export function patchYaml(raw: string, before: Value, after: Value): string {
  if (isDeepStrictEqual(before, after)) return raw
  const document = parseDocument(raw)
  if (document.errors.length > 0 || !isMap(document.contents)) return stringify(after)
  const padding = padded(raw)
  const splicer = new Splicer(raw, padding, flowItems(document))
  try {
    if (document.contents.flow || !isRecord(before) || !isRecord(after)) throw new Unsupported()
    spliceMap(splicer, document.contents, before, after)
    const spliced = applied(raw, splicer.edits)
    if (isDeepStrictEqual(parse(spliced), parse(rewritten(raw, before, after, padding)))) {
      return spliced
    }
  } catch (error) {
    if (!(error instanceof Unsupported)) throw error
  }
  return rewritten(raw, before, after, padding)
}

/** Las claves de las listas en bloque cuyos ítems son colecciones en flow. */
function flowItems(document: Document): Set<string> {
  const keys = new Set<string>()
  visit(document, {
    Pair(_, pair) {
      const first = isSeq(pair.value) && !pair.value.flow ? pair.value.items[0] : undefined
      if (isScalar(pair.key) && (isMap(first) || isSeq(first)) && first.flow) {
        keys.add(String(pair.key.value))
      }
    },
  })
  return keys
}

/** El documento entero re-escrito por `yaml`: el respaldo cuando el empalme no alcanza. */
function rewritten(raw: string, before: Value, after: Value, padding: boolean): string {
  const document = parseDocument(raw)
  patch(document, [], before, after)
  return document.toString({ flowCollectionPadding: padding })
}

/** Si el archivo escribe `[ a ]` o `[a]`: `yaml` usa un solo estilo para todo el documento, el
 *  que más usa el archivo. */
function padded(raw: string): boolean {
  const count = (pattern: RegExp) => raw.match(pattern)?.length ?? 0
  return count(/[[{] /g) >= count(/[[{][^\s\]}]/g)
}
