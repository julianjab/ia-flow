import type { Logger } from '@ia-flow/telemetry'
import { Condition } from '../condition/Condition.js'
import type { DomainEvent } from '../events/DomainEvent.js'
import type { Candidate } from './DispatchPlanner.js'

/** Lo que da los hechos de AHORA para un evento (ver `EngineOptions.revalidate`). */
export type Revalidate = (event: DomainEvent<any>) => Promise<DomainEvent<any> | undefined>

/** Una pipeline que esperó su turno, al tomarlo: corre con `event`, o ya no aplica (`stale`, con
 *  los hechos de ahora en `current`). */
export type StillApplies =
  | { event: DomainEvent<any> }
  | { stale: string; current: DomainEvent<any> }

/**
 * Una pipeline que esperó su turno detrás de otra ejecución de la task, al tomarlo: vuelve a pasar
 * los filtros baratos —el de su fuente y el suyo (`on`, scope, `when`)— contra el evento con los
 * hechos de ahora (`revalidate`). Lo que hizo la ejecución anterior (mover la card, sacarle un
 * label) puede haber dejado sin efecto lo que se decidió cuando llegó el evento.
 *
 * También el `when` de sus pasos (si ninguno correría, tampoco ella: `Pipeline.explainStepConditions`)
 * y la guarda que trae el evento (`DomainEvent.guard`): la decisión del paso que lo emitió, para
 * que un consumidor no repita en su `when` la guarda de quien lo dispara.
 *
 * Corre también sin espera si el evento trae guarda (`waited: false`): la demora pudo ser la del
 * propio paso que lo emitió, y la guarda es justo lo que dice que todavía tiene que ser cierto.
 *
 * El `whenText` no se repite: cuesta un modelo y lo que evalúa es el texto del evento, que no
 * cambió. Sin `revalidate`, o si no sabe (`undefined`) o falla, corre con el evento original, como
 * siempre.
 */
export async function stillApplies(
  candidate: Candidate,
  event: DomainEvent<any>,
  revalidate: Revalidate | undefined,
  log: Pick<Logger, 'info' | 'warn'>,
  { waited = true }: { waited?: boolean } = {},
): Promise<StillApplies> {
  if (!revalidate) return { event }
  const { pipeline, source } = candidate
  let fresh: DomainEvent<any> | undefined
  try {
    fresh = await revalidate(event)
  } catch (err) {
    log.warn(
      `${pipeline.id}: no pude releer "${event.type}" antes de correr — sigue con el original: ${err instanceof Error ? err.message : String(err)}`,
      { 'ia.pipeline.id': pipeline.id, 'ia.event.id': event.id },
    )
    return { event }
  }
  if (!fresh) return { event }
  const mismatch =
    source.explainMismatch?.(fresh) ??
    pipeline.explainMismatch(fresh) ??
    explainGuard(fresh) ??
    pipeline.explainStepConditions(fresh)
  if (!mismatch) return { event: fresh }
  const when = waited ? 'al tomar su turno' : 'al correr'
  log.info(`${pipeline.id}: ya no aplica ${when} — ${mismatch}`, {
    'ia.pipeline.id': pipeline.id,
    'ia.event.id': event.id,
  })
  return { stale: `ya no aplica ${when}: ${mismatch}`, current: fresh }
}

/** Por qué el evento ya no cumple la guarda que le puso quien lo emitió, o `undefined`. */
function explainGuard(event: DomainEvent<any>): string | undefined {
  if (!event.guard?.length) return undefined
  const guard = Condition.fromRows(event.guard)
  if (Condition.evaluateAll(guard, event.payload)) return undefined
  const failed = guard.filter((condition) => !condition.evaluate(event.payload))
  return `la guarda de quien lo emitió no se cumple: ${failed.map((condition) => condition.describe(event.payload)).join('; ')}`
}
