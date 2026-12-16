import { createLogger } from '@ia-flow/telemetry'
import type { DomainEvent } from '../events/DomainEvent.js'
import type { DroppedEvent, EventFeedback } from './EventFeedback.js'

/** Lo que va pasando con un evento frente a las ejecuciones de su task. */
interface Fate {
  /** Corridas suyas esperando turno: hasta que todas arranquen o cedan, no se sabe. */
  pending: number
  /** Algo lo atiende: una corrida arrancó, se inyectó, reanudó una pausa, o lo reemplazó otra. */
  handled: boolean
  /** Ya se resolvieron todas sus pipelines (`settled`). */
  settled: boolean
  /** El primer descarte. */
  drop?: Omit<DroppedEvent, 'event'>
  reported: boolean
}

/**
 * Lleva, por evento, si alguna pipeline con agentes lo atiende o si todas lo descartaron
 * (`ifRunning: skip`, o `superseded` al revalidar), y en ese caso se lo cuenta a la app
 * (`EventFeedback.dropped`) una vez. Sin `feedback` el coordinador no lo crea: no cuesta nada.
 */
export class DropTracker {
  readonly log = createLogger('agent-engine.engine')
  private readonly fates = new WeakMap<DomainEvent<any>, Fate>()

  constructor(private readonly feedback: EventFeedback) {}

  /** Una pipeline lo descartó con la task ocupada (`ifRunning: skip`). */
  skipped(event: DomainEvent<any>, pipelineId: string, executionId: string | undefined): void {
    this.noteDrop(this.fate(event), {
      reason: 'skipped',
      pipelineId,
      detail: `la task estaba ocupada y "${pipelineId}" descarta lo que llega mientras tanto (ifRunning: skip)`,
      ...(executionId ? { executionId } : {}),
    })
  }

  /** Una corrida suya va a pedir turno: hasta que arranque o ceda, no se sabe. */
  queued(event: DomainEvent<any>): void {
    this.fate(event).pending++
  }

  /** Una corrida suya arrancó (`ran`) o cedió su turno a otra que pide lo mismo (`ceded`). */
  took(event: DomainEvent<any>): void {
    const fate = this.fate(event)
    fate.pending--
    fate.handled = true
  }

  /** Una corrida suya tomó su turno y ya no aplicaba: su ejecución cerró `superseded`. */
  stale(
    event: DomainEvent<any>,
    pipelineId: string,
    detail: string,
    executionId: string,
    current: DomainEvent<any>,
  ): void {
    const fate = this.fate(event)
    fate.pending--
    this.noteDrop(fate, { reason: 'superseded', pipelineId, detail, executionId, current })
    this.check(event, fate)
  }

  /** Corrió en una ejecución que ya estaba (anidada). */
  nested(event: DomainEvent<any>): void {
    this.fate(event).handled = true
  }

  /** Ya se resolvieron todas sus pipelines; `handled`: lo recibió la ejecución de su task. */
  settle(event: DomainEvent<any>, handled: boolean): void {
    const fate = this.fates.get(event)
    if (!fate) return
    fate.settled = true
    if (handled) fate.handled = true
    this.check(event, fate)
  }

  private fate(event: DomainEvent<any>): Fate {
    let fate = this.fates.get(event)
    if (!fate) {
      fate = { pending: 0, handled: false, settled: false, reported: false }
      this.fates.set(event, fate)
    }
    return fate
  }

  private noteDrop(fate: Fate, drop: Omit<DroppedEvent, 'event'>): void {
    fate.drop ??= drop
  }

  private check(event: DomainEvent<any>, fate: Fate): void {
    if (fate.reported || fate.handled || !fate.settled || fate.pending > 0 || !fate.drop) return
    fate.reported = true
    try {
      this.feedback.dropped?.({ event, ...fate.drop })
    } catch (err) {
      this.log.warn(
        `el aviso de "${event.type}" descartado falló: ${err instanceof Error ? err.message : String(err)}`,
        { 'ia.event.id': event.id },
      )
    }
  }
}
