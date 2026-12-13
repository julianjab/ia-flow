/**
 * La prueba en seco de una pipeline del lienzo: su `uses` expandido más su `when`, evaluados
 * contra las muestras del tipo de evento con la misma `Condition` que usa el engine. Como el
 * runner (`canvasDocs.ts`), las condiciones guardadas van antes del `when` en una sola lista, y
 * cada `{ ref }` se reemplaza por la suya (`savedRefs.ts`).
 * Puro: sin red ni estado.
 */
import { Condition, type ConditionRow, render } from '@ia-flow/rules'
import {
  type CanvasPipelineInput,
  type ConditionParamValue,
  type EventSampleInfo,
  type SavedCondition,
} from '@ia-flow/shared'
import { resolveSavedRefs } from '@/features/canvas/savedRefs'

/** El login del runner en GitHub (`{{runner.bot}}`) si el runner no lo dice (`GET canvas/conditions`). */
export const DEFAULT_BOT = 'ia-flow[bot]'

export interface SampleVerdict {
  eventId: string
  recordedAt: string
  passes: boolean
  /** La fila que no se cumple, con lo que vino (`actor neq "x" (vino "x")`). */
  failing?: string
}

export interface DryRunResult {
  verdicts: SampleVerdict[]
  /** No se pudo armar la condición (un id que no existe, una regex inválida). */
  error?: string
}

/** Un `uses` de una pipeline, con `with` opcional como llega en `CanvasPipelineInput`. */
type UseLike = string | { id: string; with?: Record<string, ConditionParamValue> }

const isEmpty = (value: ConditionParamValue | undefined): value is undefined =>
  value === undefined || value === '' || (Array.isArray(value) && value.length === 0)

/** Los parámetros de una condición con los valores de la pipeline sobre sus `default`. Tira si a
 *  uno no le toca ningún valor. */
export function resolveParams(
  condition: SavedCondition,
  given: Record<string, ConditionParamValue>,
): Record<string, ConditionParamValue> {
  const params: Record<string, ConditionParamValue> = {}
  for (const param of condition.params ?? []) {
    // Un valor vacío (`''`, `[]`) cuenta como no dado, igual que en el runner (`savedConditions.ts`).
    const value = [given[param.name], param.default].find((candidate) => !isEmpty(candidate))
    if (value === undefined)
      throw new Error(`"${condition.name}" necesita un valor para "${param.label}"`)
    params[param.name] = value
  }
  return params
}

/** El `uses` como filas, con `{{runner.bot}}` y `{{params.x}}` resueltos. Tira si un id no es una
 *  condición o si falta el valor de un parámetro. */
export function expandUses(
  uses: readonly UseLike[],
  conditions: readonly SavedCondition[],
  bot: string,
): ConditionRow[] {
  return uses.flatMap((use) => {
    const id = typeof use === 'string' ? use : use.id
    const condition = conditions.find((candidate) => candidate.id === id)
    if (!condition) throw new Error(`usa "${id}", que no es una condición guardada`)
    const params = resolveParams(condition, typeof use === 'string' ? {} : (use.with ?? {}))
    return render(condition.when, { runner: { bot }, params }) as ConditionRow[]
  })
}

export function dryRun(
  pipeline: Pick<CanvasPipelineInput, 'uses' | 'when'>,
  conditions: readonly SavedCondition[],
  samples: readonly EventSampleInfo[],
  bot: string = DEFAULT_BOT,
): DryRunResult {
  let built: Condition[]
  try {
    const rows = resolveSavedRefs(
      [
        ...expandUses(pipeline.uses ?? [], conditions, bot),
        ...((pipeline.when ?? []) as ConditionRow[]),
      ],
      conditions,
      bot,
    )
    built = Condition.fromRows(rows)
  } catch (error) {
    return { verdicts: [], error: (error as Error).message }
  }
  const verdicts = samples.map(({ eventId, recordedAt, payload }) => {
    const passes = Condition.evaluateAll(built, payload)
    const failing = passes ? undefined : built.find((condition) => !condition.evaluate(payload))
    return {
      eventId,
      recordedAt,
      passes,
      ...(failing ? { failing: failing.describe(payload) } : {}),
    }
  })
  return { verdicts }
}
