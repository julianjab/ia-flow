/**
 * Las condiciones guardadas que una pipeline del lienzo usa por id (`uses: [not-echo]`). Se
 * expanden AL CARGAR, como los `vars` de una fuente: el engine ve un `when` común y no sabe que
 * existen. Su `when` puede leer `{{runner.*}}` (el login del runner) y `{{params.*}}` (los
 * valores con que la usa cada pipeline, o los de por defecto), que se resuelven en ese momento.
 */

import { render } from '@ia-flow/agent-engine'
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
    const condition = conditions.find((candidate) => candidate.id === id)
    if (!condition) throw new Error(`usa "${id}", que no es una condición guardada`)
    if (id === NOT_ECHO.id && !context.runner.bot) {
      throw new Error(`«${condition.name}» necesita el login del runner ({{runner.bot}})`)
    }
    const params = paramValues(condition, typeof use === 'string' ? {} : use.with)
    const root = { ...context, params } as unknown as Record<string, unknown>
    return render(condition.when, root) as CardCondition[]
  })
}

/** Las pipelines que usan una condición: «se usa en N». */
export function usedBy(
  id: string,
  pipelines: readonly CanvasPipeline[],
): { id: string; name: string }[] {
  return pipelines
    .filter((pipeline) => pipeline.uses.some((use) => canvasUseId(use) === id))
    .map((pipeline) => ({ id: pipeline.id, name: pipeline.name }))
}

const PARAM_REF = /\{\{\s*params\.([\w-]+)\s*\}\}/g

/** Lo que está mal en una condición antes de guardarla: un `{{params.x}}` que no declara, o dos
 *  parámetros con el mismo nombre. */
export function conditionProblems(input: SavedConditionInput): string[] {
  const declared = new Set(input.params.map((param) => param.name))
  const problems: string[] = []
  if (declared.size !== input.params.length) problems.push('dos parámetros con el mismo nombre')
  const used = new Set([...JSON.stringify(input.when).matchAll(PARAM_REF)].map((m) => m[1]))
  for (const name of used) {
    if (!declared.has(name as string)) problems.push(`usa {{params.${name}}}, que no declara`)
  }
  return problems
}
