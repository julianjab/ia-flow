/**
 * Las condiciones guardadas que un `when` usa por `{ ref: id }` (T96). Como las de `uses`, se
 * expanden con sus parámetros, pero por `ref` no se les pasan valores: valen sólo las que tienen
 * default en todos. Lo mismo que hace el runner (`savedConditions.ts`) al cargar. Puro.
 */
import { type ConditionRow, refsOf, render } from '@ia-flow/rules'
import type { ConditionParamValue, SavedCondition } from '@ia-flow/shared'
import type { NamedOption } from '@/ui/conditionRows'

const isEmpty = (value: ConditionParamValue | undefined): boolean =>
  value === undefined || value === '' || (Array.isArray(value) && value.length === 0)

/** Se puede usar por `ref`: ninguno de sus parámetros se queda sin valor. */
export const usableByRef = (condition: SavedCondition): boolean =>
  (condition.params ?? []).every((param) => !isEmpty(param.default))

/** Las que una fila puede elegir como `{ ref }` (sin `except`, la que se está editando). */
export function namedOptions(
  conditions: readonly SavedCondition[],
  except?: string,
): NamedOption[] {
  return conditions
    .filter((condition) => condition.id !== except && usableByRef(condition))
    .map((condition) => ({ id: condition.id, label: condition.name }))
}

/** Lo que rompería la carga por los `ref` de `rows`, siguiéndolos: uno que no existe, uno con
 *  parámetros sin default, o uno que vuelve a `self` (la condición que se edita). */
export function refIssues(
  rows: readonly unknown[],
  conditions: readonly SavedCondition[],
  self?: string,
): string[] {
  const issues: string[] = []
  const seen = new Set<string>()
  const visit = (ids: string[]): void => {
    for (const id of ids) {
      if (id === self) issues.push('se usa a sí misma (por otra condición guardada)')
      if (seen.has(id) || id === self) continue
      seen.add(id)
      const condition = conditions.find((candidate) => candidate.id === id)
      if (!condition) {
        issues.push(`«${id}» no es una condición guardada`)
        continue
      }
      if (!usableByRef(condition))
        issues.push(`«${condition.name}» pide parámetros sin valor por defecto`)
      visit(refsOf(condition.when as ConditionRow[]))
    }
  }
  visit(refsOf(rows as ConditionRow[]))
  return [...new Set(issues)]
}

/** Las filas con cada `{ ref }` reemplazado por el `when` de su condición (un grupo `all`, que
 *  pliega sus filas igual que afuera), recursivo. Tira con un id que no existe, un parámetro sin
 *  default o un ciclo. */
export function resolveSavedRefs(
  rows: readonly ConditionRow[],
  conditions: readonly SavedCondition[],
  bot: string,
  stack: readonly string[] = [],
): ConditionRow[] {
  const resolve = (row: ConditionRow): ConditionRow => {
    const logic = row.logic !== undefined ? { logic: row.logic } : {}
    if ('ref' in row)
      return { ...refNode(row.ref, conditions, bot, stack), ...logic } as ConditionRow
    if ('not' in row) return { not: resolve(row.not), ...logic }
    if ('any' in row && row.any) return { any: row.any.map(resolve), ...logic }
    if ('all' in row && row.all) return { all: row.all.map(resolve), ...logic }
    return row
  }
  return rows.map(resolve)
}

function refNode(
  id: string,
  conditions: readonly SavedCondition[],
  bot: string,
  stack: readonly string[],
): ConditionRow {
  const condition = conditions.find((candidate) => candidate.id === id)
  if (!condition) throw new Error(`usa "${id}", que no es una condición guardada`)
  if (stack.includes(id)) throw new Error(`ciclo de condiciones: ${[...stack, id].join(' → ')}`)
  if (!usableByRef(condition)) {
    throw new Error(
      `"${condition.name}" pide parámetros sin valor por defecto: por ref no se le pasan`,
    )
  }
  const params = Object.fromEntries(
    (condition.params ?? []).map((param) => [param.name, param.default]),
  )
  const when = render(condition.when, { runner: { bot }, params }) as ConditionRow[]
  return { all: resolveSavedRefs(when, conditions, bot, [...stack, id]) }
}
