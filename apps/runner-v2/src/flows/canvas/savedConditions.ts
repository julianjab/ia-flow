/**
 * Las condiciones guardadas que una pipeline del lienzo usa por id (`uses: [not-echo]`). Se
 * expanden AL CARGAR, como los `vars` de una fuente: el engine ve un `when` común y no sabe que
 * existen. Su `when` puede leer `{{runner.*}}` (el login del runner) y `{{params.*}}` (los
 * valores con que la usa cada pipeline, o los de por defecto), que se resuelven en ese momento.
 */

import { type ConditionRow, refsOf, render } from '@ia-flow/agent-engine'
import {
  type CanvasPipeline,
  type CanvasUse,
  type CardCondition,
  type ConditionParamValue,
  canvasUseId,
  type SavedCondition,
  type SavedConditionInput,
} from '@ia-flow/shared'
import { RUNNER_WRITE_AGE } from '../../intake/actor.js'

/** Lo que una condición guardada puede leer al expandirse. */
export interface ExpandContext {
  runner: { bot?: string }
}

/**
 * «No es eco» (decisión 13): `actor ≠ {{runner.bot}} O edad_escritura_runner > 30 s`. La edad
 * sale del registro de escrituras del runner (`RunnerWrites`). Si el runner no registró ninguna
 * escritura en el objeto, la edad no viene y manda el actor: un evento del bot sin escritura
 * registrada (un `gh` en bash) sigue siendo eco. Va en un grupo `any`, así el `when` de la
 * pipeline que sigue se encadena con el grupo entero.
 */
export const NOT_ECHO: SavedCondition = {
  id: 'not-echo',
  name: 'No es eco',
  description:
    'El evento no lo causó el propio runner: lo hizo otro, o hace más de 30 s que el runner escribió en ese objeto.',
  when: [
    {
      any: [
        { field: 'actor', op: 'neq', value: '{{runner.bot}}' },
        { field: RUNNER_WRITE_AGE, op: 'gt', value: 30 },
      ],
    },
  ],
  params: [],
  proposed: [],
  seeded: true,
  caveats: [
    'Lo que un agente escribe con gh en bash no queda en el registro: un evento del runner sobre un objeto donde sólo escribió así cuenta como eco aunque hayan pasado más de 30 s.',
  ],
}

/** Las que trae la org de entrada: por ahora, sólo «No es eco». */
export const SEEDED_CONDITIONS: readonly SavedCondition[] = [NOT_ECHO]

/** Las de la org: las sembradas, con lo editado encima (mismo id), y las propias después. */
export function mergeConditions(
  seeded: readonly SavedCondition[],
  stored: readonly SavedConditionInput[],
): SavedCondition[] {
  const byId = new Map(stored.map((input) => [input.id, input]))
  const edited = seeded.map((condition) => {
    const own = byId.get(condition.id)
    return own ? { ...condition, ...own, seeded: true } : condition
  })
  const seededIds = new Set(seeded.map((condition) => condition.id))
  const own = stored
    .filter((input) => !seededIds.has(input.id))
    .map((input) => ({ ...input, proposed: [], caveats: [], seeded: false }))
  return [...edited, ...own]
}

/** Las de la org en un store del lienzo: las sembradas con lo editado, y las propias. */
export function orgConditions(store: { conditions(): SavedConditionInput[] }): SavedCondition[] {
  return mergeConditions(SEEDED_CONDITIONS, store.conditions())
}

const isEmpty = (value: ConditionParamValue | undefined): boolean =>
  value === undefined || value === '' || (Array.isArray(value) && value.length === 0)

/** Los valores de los parámetros con que se expande una condición: los de la pipeline sobre los
 *  de por defecto (uno vacío no cuenta). Uno sin valor rompe la carga, diciendo cuál. */
function paramValues(
  condition: SavedCondition,
  given: Record<string, ConditionParamValue>,
): Record<string, ConditionParamValue> {
  const values: Record<string, ConditionParamValue> = {}
  for (const param of condition.params) {
    // Un valor vacío (`''`, `[]`) cuenta como no dado, igual que en la prueba en seco de la web.
    const value = [given[param.name], param.default].find((candidate) => !isEmpty(candidate))
    if (value === undefined) {
      throw new Error(`«${condition.name}» necesita un valor para «${param.label}»`)
    }
    values[param.name] = value
  }
  return values
}

/** Lo que usa una pipeline, ya expandido y antes de su propio `when`. Un id que no existe, un
 *  parámetro sin valor o una plantilla que no se puede resolver rompen la carga, diciendo cuál. */
export function expandUses(
  uses: readonly CanvasUse[],
  conditions: readonly SavedCondition[],
  context: ExpandContext,
): CardCondition[] {
  return uses.flatMap((use) => {
    const id = canvasUseId(use)
    return expand(found(id, conditions), typeof use === 'string' ? {} : use.with, context)
  })
}

function found(id: string, conditions: readonly SavedCondition[]): SavedCondition {
  const condition = conditions.find((candidate) => candidate.id === id)
  if (!condition) throw new Error(`usa "${id}", que no es una condición guardada`)
  return condition
}

/** El `when` de una condición con sus plantillas resueltas. */
function expand(
  condition: SavedCondition,
  given: Record<string, ConditionParamValue>,
  context: ExpandContext,
): CardCondition[] {
  if (condition.id === NOT_ECHO.id && !context.runner.bot) {
    throw new Error(`«${condition.name}» necesita el login del runner ({{runner.bot}})`)
  }
  const root = { ...context, params: paramValues(condition, given) } as unknown as Record<
    string,
    unknown
  >
  return render(condition.when, root) as CardCondition[]
}

/** Se puede usar por `ref`: por ahí no se pasan valores, así que todos sus parámetros tienen
 *  default. */
const usableByRef = (condition: SavedCondition): boolean =>
  condition.params.every((param) => !isEmpty(param.default))

/**
 * Las filas con cada `{ ref: id }` reemplazado por el `when` de esa condición guardada (un grupo
 * `all`, que pliega sus filas igual que afuera), recursivo y con los parámetros por defecto. Un id
 * que no existe, uno con parámetros sin default o un ciclo rompen la carga, diciendo cuál.
 */
export function resolveSavedRefs(
  rows: readonly CardCondition[],
  conditions: readonly SavedCondition[],
  context: ExpandContext,
  stack: readonly string[] = [],
): CardCondition[] {
  const resolve = (row: ConditionRow): ConditionRow => {
    const logic = row.logic !== undefined ? { logic: row.logic } : {}
    if ('ref' in row) return { ...refNode(row.ref, conditions, context, stack), ...logic }
    if ('not' in row) return { not: resolve(row.not), ...logic }
    if ('any' in row && row.any) return { any: row.any.map(resolve), ...logic }
    if ('all' in row && row.all) return { all: row.all.map(resolve), ...logic }
    return row
  }
  return (rows as ConditionRow[]).map(resolve) as CardCondition[]
}

function refNode(
  id: string,
  conditions: readonly SavedCondition[],
  context: ExpandContext,
  stack: readonly string[],
): ConditionRow {
  const condition = found(id, conditions)
  if (stack.includes(id)) throw new Error(`ciclo de condiciones: ${[...stack, id].join(' → ')}`)
  if (!usableByRef(condition)) {
    throw new Error(
      `«${condition.name}» pide parámetros sin valor por defecto: por ref no se le pasan, va en uses`,
    )
  }
  const when = resolveSavedRefs(expand(condition, {}, context), conditions, context, [...stack, id])
  return { all: when as ConditionRow[] }
}

/** Los ids que alcanza una lista, siguiendo los `ref` de las condiciones guardadas. */
function reachable(ids: readonly string[], conditions: readonly SavedCondition[]): Set<string> {
  const seen = new Set<string>()
  const visit = (id: string): void => {
    if (seen.has(id)) return
    seen.add(id)
    const condition = conditions.find((candidate) => candidate.id === id)
    for (const next of refsOf(condition?.when as ConditionRow[] | undefined)) visit(next)
  }
  for (const id of ids) visit(id)
  return seen
}

/** Las pipelines que usan una condición, por `uses` o por `ref` en su `when`, directo o a través
 *  de otra condición guardada: «se usa en N». */
export function usedBy(
  id: string,
  pipelines: readonly CanvasPipeline[],
  conditions: readonly SavedCondition[] = [],
): { id: string; name: string }[] {
  return pipelines
    .filter((pipeline) => {
      const direct = [...pipeline.uses.map(canvasUseId), ...refsOf(pipeline.when as ConditionRow[])]
      return reachable(direct, conditions).has(id)
    })
    .map((pipeline) => ({ id: pipeline.id, name: pipeline.name }))
}

const PARAM_REF = /\{\{\s*params\.([\w-]+)\s*\}\}/g

/** Lo que está mal en una condición antes de guardarla: un `{{params.x}}` que no declara, dos
 *  parámetros con el mismo nombre, o (con `conditions`, las de la org) un `ref` que no existe, que
 *  pide parámetros sin default o que vuelve a ella. */
export function conditionProblems(
  input: SavedConditionInput,
  conditions: readonly SavedCondition[] = [],
): string[] {
  const declared = new Set(input.params.map((param) => param.name))
  const problems: string[] = []
  if (declared.size !== input.params.length) problems.push('dos parámetros con el mismo nombre')
  const used = new Set([...JSON.stringify(input.when).matchAll(PARAM_REF)].map((m) => m[1]))
  for (const name of used) {
    if (!declared.has(name as string)) problems.push(`usa {{params.${name}}}, que no declara`)
  }
  const others = conditions.filter((condition) => condition.id !== input.id)
  const refs = reachable(refsOf(input.when as ConditionRow[]), others)
  for (const id of refs) {
    const condition = others.find((candidate) => candidate.id === id)
    if (id === input.id) problems.push('se usa a sí misma (por otra condición guardada)')
    else if (!condition) problems.push(`usa "${id}", que no es una condición guardada`)
    else if (!usableByRef(condition)) {
      problems.push(`«${condition.name}» pide parámetros sin valor por defecto`)
    }
  }
  return problems
}
