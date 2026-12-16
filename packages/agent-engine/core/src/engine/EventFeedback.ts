import type { DomainEvent } from '../events/DomainEvent.js'

/**
 * Un evento que ninguna pipeline con agentes va a atender, y por qué:
 * - `skipped`: su task estaba ocupada y la regla es `ifRunning: skip`.
 * - `superseded`: esperó su turno y, al tomarlo, ya no aplicaba (`revalidate`): su ejecución
 *   cerró `superseded`.
 */
export interface DroppedEvent {
  event: DomainEvent<any>
  reason: 'skipped' | 'superseded'
  /** La pipeline que lo descartó (la primera, si fueron varias). */
  pipelineId: string
  /** Qué pasó, en palabras (ej. el `when` que dejó de cumplirse). */
  detail: string
  /** La ejecución con la que chocó (`skipped`) o la que cerró (`superseded`). */
  executionId?: string
  /** `superseded`: el evento con los hechos de ahora (`revalidate`) — ej. a qué columna pasó. */
  current?: DomainEvent<any>
}

/**
 * Lo que la app quiere saber de lo que pasó con un evento frente a la ejecución de su task — para
 * contárselo a quien lo mandó (ver `EngineOptions.feedback`). Se llama sincrónico y una sola vez
 * por evento; un callback que tira no corta el despacho.
 */
export interface EventFeedback {
  /** Ninguna pipeline con agentes lo atiende: todas las que lo iban a correr lo descartaron. No se
   *  llama si alguna corrió, si se inyectó al paso activo o si reanudó una pausa. */
  dropped?(drop: DroppedEvent): void
}
