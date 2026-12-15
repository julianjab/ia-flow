import { type ConditionRow, isGroup, isNot, isRef } from './Condition.js'

/**
 * Una condición con nombre: un nodo del árbol (hoja, `all`, `any`, `not` o `ref` a otra) con su
 * `description` y, si sólo tiene sentido sobre algunos eventos, su `on`. Se usa con
 * `{ ref: <id> }` donde va una fila.
 */
export type NamedCondition = ConditionRow & {
  description?: string
  /** Los eventos sobre los que vale: usarla en un `when` que escucha otro evento rompe la carga. */
  on?: string[]
}

/** Las condiciones con nombre de una config, por id. */
export type ConditionCatalog = Record<string, NamedCondition>

export interface ResolveOptions {
  /** Los eventos que escucha quien usa el `when`: una condición con `on` que no los cubre a
   *  todos tira. Sin esto no se mira el `on`. */
  events?: readonly string[]
}

/** El nodo de una condición con nombre, sin lo que no es del árbol (`description`, `on`, y un
 *  `logic` que afuera no significa nada: lo pone quien la usa). */
function bareNode(named: NamedCondition): ConditionRow {
  const { description: _d, on: _o, logic: _l, ...node } = named
  return node as ConditionRow
}

/**
 * Las filas con cada `{ ref: id }` reemplazado por el nodo de su condición, recursivo. El `logic`
 * del `ref` pasa al nodo que lo reemplaza. Un id que no está, un ciclo (`a → b → a`) o un `on` que
 * no cubre `options.events` tiran, diciendo cuál.
 */
export function resolveRefs(
  rows: readonly ConditionRow[] | undefined,
  catalog: ConditionCatalog,
  options: ResolveOptions = {},
): ConditionRow[] {
  return (rows ?? []).map((row) => resolveRow(row, catalog, options, []))
}

function resolveRow(
  row: ConditionRow,
  catalog: ConditionCatalog,
  options: ResolveOptions,
  stack: string[],
): ConditionRow {
  const logic = row.logic !== undefined ? { logic: row.logic } : {}
  if (isRef(row))
    return { ...resolveRef(row.ref, catalog, options, stack), ...logic } as ConditionRow
  if (isNot(row)) return { not: resolveRow(row.not, catalog, options, stack), ...logic }
  if (isGroup(row)) {
    const children = (row.any ?? row.all).map((child) => resolveRow(child, catalog, options, stack))
    return row.any !== undefined ? { any: children, ...logic } : { all: children, ...logic }
  }
  return row
}

/** El nodo de la condición `id`, ya resuelto. */
function resolveRef(
  id: string,
  catalog: ConditionCatalog,
  options: ResolveOptions,
  stack: string[],
): ConditionRow {
  const named = Object.hasOwn(catalog, id) ? catalog[id] : undefined
  if (named === undefined) {
    const known = Object.keys(catalog)
    throw new Error(
      `condición "${id}": no existe${known.length > 0 ? ` — hay: ${known.join(', ')}` : ' (no hay condiciones con nombre)'}`,
    )
  }
  if (stack.includes(id)) {
    throw new Error(`condición "${id}": ciclo ${[...stack, id].join(' → ')}`)
  }
  checkOn(id, named, options)
  return resolveRow(bareNode(named), catalog, options, [...stack, id])
}

function checkOn(id: string, named: NamedCondition, options: ResolveOptions): void {
  if (named.on === undefined || options.events === undefined) return
  const outside = options.events.filter((event) => !named.on?.includes(event))
  if (outside.length > 0) {
    throw new Error(
      `condición "${id}": vale sobre ${named.on.join(', ')}, no sobre ${outside.join(', ')}`,
    )
  }
}

/**
 * Valida un catálogo entero: cada condición se resuelve (ids que existen, sin ciclos). Tira con
 * la primera que falla. Para cargar una config y que un `ref` roto no espere a usarse.
 */
export function checkCatalog(catalog: ConditionCatalog): void {
  for (const [id, named] of Object.entries(catalog)) {
    try {
      resolveRow(bareNode(named), catalog, {}, [id])
    } catch (error) {
      throw new Error(`condición "${id}": ${(error as Error).message}`)
    }
  }
}

/** Los ids que una lista referencia (sin resolverlos): «se usa en N». */
export function refsOf(rows: readonly ConditionRow[] | undefined): string[] {
  const found = new Set<string>()
  const visit = (row: ConditionRow): void => {
    if (isRef(row)) found.add(row.ref)
    else if (isNot(row)) visit(row.not)
    else if (isGroup(row)) (row.any ?? row.all).forEach(visit)
  }
  for (const row of rows ?? []) visit(row)
  return [...found]
}
