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

/** Un evento que recibió el paso activo de la ejecución de su task (`injects`). */
export interface InjectedEvent {
  event: DomainEvent<any>
  executionId: string
  /** El paso (agente) que lo aceptó. */
  stepId?: string
}

/** Un evento con una corrida esperando turno detrás de la ejecución de su task. */
export interface QueuedEvent {
  event: DomainEvent<any>
  /** La pipeline que espera (la primera, si fueron varias). */
  pipelineId: string
  /** La ejecución que corre en la task, si ya arrancó. */
  executionId?: string
}

/**
 * Lo que la app quiere saber de lo que pasó con un evento frente a la ejecución de su task — para
 * contárselo a quien lo mandó (ver `EngineOptions.feedback`). Se llama sincrónico, desde el
 * despacho; un callback que tira no corta el despacho.
 */
export interface EventFeedback {
  /** El paso activo de la ejecución de su task lo aceptó: lo lee en su próxima vuelta. */
  injected?(ack: InjectedEvent): void
  /** Una pipeline con agentes lo va a correr cuando la task se libere (`ifRunning: wait` o
   *  `interrupt`). Una vez por evento, aunque esperen varias o vuelva por `Redelivery`. */
  queued?(ack: QueuedEvent): void
  /** La corrida que esperaba turno por él (`queued`) lo tomó y corre: ya no espera. Una vez por
   *  evento; no se llama si al tomarlo ya no aplicaba (eso es `dropped`). */
  started?(ack: QueuedEvent & { executionId: string }): void
  /** Ninguna pipeline con agentes lo atiende: todas las que lo iban a correr lo descartaron. Una
   *  vez por evento. No se llama si alguna corrió, si se inyectó o si reanudó una pausa. */
  dropped?(drop: DroppedEvent): void
}
