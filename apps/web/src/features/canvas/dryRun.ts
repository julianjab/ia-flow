/**
 * La prueba en seco de una pipeline del lienzo: su `uses` expandido más su `when`, evaluados
 * contra las muestras del tipo de evento con la misma `Condition` que usa el engine. Como el
 * runner (`canvasDocs.ts`), las condiciones guardadas van antes del `when` en una sola lista.
 * Puro: sin red ni estado.
 */
import { Condition, type ConditionRow, render } from '@ia-flow/rules'
import type { CanvasPipelineInput, EventSampleInfo, SavedCondition } from '@ia-flow/shared'

/**
 * El login del runner en GitHub (`{{runner.bot}}`), mientras el backend no lo exponga.
 * TODO(T32): pedirle `runner.bot` al runner (p. ej. en `GET canvas/conditions`) en vez de suponer
 * el de la App.
 */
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

/** El `uses` como filas, con `{{runner.bot}}` resuelto. Tira si un id no es una condición. */
export function expandUses(
  uses: readonly string[],
  conditions: readonly SavedCondition[],
  bot: string,
): ConditionRow[] {
  return uses.flatMap((id) => {
    const condition = conditions.find((candidate) => candidate.id === id)
    if (!condition) throw new Error(`usa "${id}", que no es una condición guardada`)
    return render(condition.when, { runner: { bot } }) as ConditionRow[]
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
    const rows = [
      ...expandUses(pipeline.uses ?? [], conditions, bot),
      ...((pipeline.when ?? []) as ConditionRow[]),
    ]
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
