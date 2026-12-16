import { createLogger } from '@ia-flow/telemetry'
import type { DomainEvent } from '../events/DomainEvent.js'
import type { DroppedEvent, EventFeedback } from './EventFeedback.js'
import type { Offer } from './ExecutionCoordinator.js'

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
 * Le cuenta a la app (`EventFeedback`) qué pasó con cada evento frente a la ejecución de su task:
 * que lo recibió el paso activo (`injected`), que espera turno (`queued`, una vez por evento) o que
 * ninguna pipeline con agentes lo atiende (`dropped`: todas lo descartaron por `ifRunning: skip` o
 * cerraron `superseded` al revalidar). Sin `feedback` el coordinador no lo crea: no cuesta nada.
 */
export class FeedbackTracker {
  readonly log = createLogger('agent-engine.engine')
  private readonly fates = new WeakMap<DomainEvent<any>, Fate>()
  /** Los eventos ya avisados como en cola: uno que vuelve (`Redelivery`) no se avisa dos veces. */
  private readonly queuedOnce = new WeakSet<DomainEvent<any>>()
  /** Los eventos en cola cuya corrida ya arrancó: avisa la primera. */
  private readonly startedOnce = new WeakSet<DomainEvent<any>>()

  constructor(private readonly feedback: EventFeedback) {}

  /** El paso activo de la ejecución de su task lo aceptó. */
  injected(event: DomainEvent<any>, offer: Extract<Offer, { kind: 'injected' }>): void {
    const { executionId, stepId } = offer
    this.call(event, 'injected', () =>
      this.feedback.injected?.({ event, executionId, ...(stepId ? { stepId } : {}) }),
    )
  }

  /** Una corrida suya espera turno detrás de la ejecución de su task (`wait`/`interrupt`). */
  waiting(event: DomainEvent<any>, pipelineId: string, executionId: string | undefined): void {
    if (this.queuedOnce.has(event)) return
    this.queuedOnce.add(event)
    this.call(event, 'queued', () =>
      this.feedback.queued?.({ event, pipelineId, ...(executionId ? { executionId } : {}) }),
    )
  }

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

  /** La primera corrida suya que esperaba turno lo tomó y corre (después de revalidar). */
  started(event: DomainEvent<any>, pipelineId: string, executionId: string): void {
    if (this.startedOnce.has(event)) return
    this.startedOnce.add(event)
    this.call(event, 'started', () => this.feedback.started?.({ event, pipelineId, executionId }))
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
    const drop = fate.drop
    this.call(event, 'dropped', () => this.feedback.dropped?.({ event, ...drop }))
  }

  /** Un callback de la app que tira no corta el despacho: se loguea. */
  private call(event: DomainEvent<any>, what: keyof EventFeedback, fn: () => void): void {
    try {
      fn()
    } catch (err) {
      this.log.warn(
        `feedback.${what} de "${event.type}" falló: ${err instanceof Error ? err.message : String(err)}`,
        { 'ia.event.id': event.id },
      )
    }
  }
}
