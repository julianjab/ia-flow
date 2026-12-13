import { createLogger, traced } from '@ia-flow/telemetry'
import {
  Capabilities,
  type CapabilityBindings,
  type CapabilityInvoker,
} from '../capability/Capabilities.js'
import { CapabilityTextClassifier } from '../condition/CapabilityTextClassifier.js'
import type { TextClassifier } from '../condition/TextClassifier.js'
import type { DomainEvent } from '../events/DomainEvent.js'
import type { EventBus, Unsubscribe } from '../events/EventBus.js'
import type { StepNote } from '../pipeline/actions/NoteStep.js'
import type { Pipeline } from '../pipeline/Pipeline.js'
import { ConcurrencyLimits } from './ConcurrencyLimits.js'
import { DefaultFlowsSource } from './DefaultFlowsSource.js'
import {
  type DispatchDecision,
  type DispatchJournal,
  type DispatchRecord,
  dispatchDecisions,
  type NoteAuthor,
} from './DispatchJournal.js'
import { type DispatchPlan, DispatchPlanner } from './DispatchPlanner.js'
import { ExecutionCoordinator } from './ExecutionCoordinator.js'
import type { ExecutionStore } from './ExecutionStore.js'
import type { OriginLimits } from './Limits.js'
import type { PipelineSource } from './PipelineSource.js'
import { Redelivery } from './Redelivery.js'
import { type DispatchOutcome, RunLauncher } from './RunLauncher.js'
import { TransientRetries } from './TransientRetries.js'
import { dispatchTrace } from './tracing.js'

/** La red del engine sobre la cadena de derivación (EmitAction, Agent.emitOn), aparte de los
 *  topes de producto (`originLimits`, `Limits.ts`): corta aunque nadie haya fijado ninguno. */
export const DEFAULT_MAX_EVENT_DEPTH = 10

export interface EngineOptions {
  bus: EventBus
  /** Una fuente, o varias (ej. una por proyecto de la app): cada una con su propio filtro y sus
   *  defaults. La prioridad `exclusive`/`position` se decide entre TODAS. */
  pipelines: PipelineSource | PipelineSource[]
  maxEventDepth?: number
  /**
   * Con esto, cada corrida de una pipeline con agentes es una EJECUCIÓN de la task del evento:
   * una task nunca corre dos a la vez, y un evento para una task con una ejecución en curso se le
   * ofrece primero a su paso activo (`injects` del agente) — o, si está pausada, a su pausa, que
   * la reanuda si es un evento que espera. Si no, cada regla decide con su `ifRunning` (esperar o
   * descartarlo). Sin esto, el comportamiento es el de siempre: todo lo que matchea corre en
   * paralelo, y una `PauseAction` falla.
   */
  executions?: ExecutionStore
  /** A qué task pertenece un evento. Default: el `scope` del evento (sin scope, no hay task y no
   *  hay ejecución). */
  executionKey?: (event: DomainEvent<any>) => string | undefined
  /** Cómo se lee un evento inyectado en la conversación del agente. Default: tipo + payload. */
  formatMessage?: (event: DomainEvent<any>) => string
  /**
   * El evento con los hechos de AHORA (la card como está, sus labels), para una pipeline que
   * esperó su turno detrás de otra ejecución de la task (`ifRunning: wait`/`interrupt`): al
   * tomarlo, vuelve a pasar su `when` contra lo que devuelve, y si ya no aplica no corre (la
   * ejecución cierra `superseded` con el motivo). `undefined` = no se sabe: corre con el original.
   * Sin esto, como siempre: corre con lo que se decidió cuando llegó el evento.
   */
  revalidate?: (event: DomainEvent<any>) => Promise<DomainEvent<any> | undefined>
  /**
   * Quién cumple cada `Capability` por nombre (`whenText`, `fileFocus`, …): un `Runnable` —
   * típicamente un `Agent` con un modelo chico —, fijo o resuelto en cada pedido. Una capacidad
   * sin nadie está apagada y quien la pide degrada (un `whenText` no corre, `fs_read` ignora
   * `focus`).
   */
  capabilities?: CapabilityBindings
  /** Quién evalúa los `whenText`. Default: la capacidad `whenText` (`CapabilityTextClassifier`). */
  textClassifier?: TextClassifier
  /**
   * Aplicar los topes por agente (`AgentDefinitionProps.maxConcurrent`) y por provider
   * (`Provider.maxConcurrent`, `canAccept`). Default: sí. Un agente pide su lugar al entrar a su
   * paso — con su ejecución ya en curso —, así que el tope global (`executions`) sigue siendo el
   * techo. Uno que corre fuera de una pipeline (capacidad, sub-agente) no los ocupa.
   */
  limits?: boolean
  /**
   * Si un evento lo produjo el propio sistema (ej. un webhook cuyo `sender` es el bot del engine):
   * nunca interrumpe (`ifRunning: 'interrupt'`), sólo espera. Es la red contra que un agente se
   * interrumpa solo con el eco de algo que hizo su propia ejecución — un evento emitido ADENTRO de
   * ella ya no la espera (`executionId`), pero el eco que vuelve por un webhook no lo trae.
   * Default: ninguno.
   */
  selfOriginated?: (event: DomainEvent<any>) => boolean
  /** Qué pasó, en palabras, cuando `pipeline` interrumpe por `event` — lo lee el agente en el
   *  aviso y queda en `steps.interruption.reason` (ej. "la tarjeta pasó a Review"). Default: el
   *  tipo del evento y la pipeline que viene. */
  interruptReason?: (event: DomainEvent<any>, pipeline: Pipeline) => string
  /** Dónde anotar cada evento despachado y qué se decidió con él (ver `DispatchJournal`). */
  dispatchJournal?: DispatchJournal
  /**
   * Los topes de la org sobre la cadena de un evento (profundidad, costo por origin), leídos en
   * cada despacho: se editan en caliente. Una pipeline los reemplaza con su `limits`. Sin esto,
   * sin tope (más allá de `maxEventDepth`, la red del engine). Ver `Limits.ts`.
   */
  originLimits?: () => OriginLimits | undefined
  /** Lo gastado (USD estimados) por la cadena de un origin: sin esto, el tope de costo no aplica. */
  originCost?: (originId: string) => number
}

/** La task de un evento: su `scope` con las claves ordenadas — dos eventos de la misma task
 *  dan la misma clave aunque el scope se haya armado en otro orden. */
export function scopeExecutionKey(event: DomainEvent<any>): string | undefined {
  const scope = event.scope ?? {}
  const keys = Object.keys(scope).sort()
  if (keys.length === 0) return undefined
  return JSON.stringify(keys.map((key) => [key, scope[key]]))
}

/** El mensaje de un error — el de cada corrida, si fallaron varias (`AggregateError`). */
function errorMessage(err: unknown): string {
  if (err instanceof AggregateError && err.errors.length > 0) {
    return `${err.message}: ${err.errors.map(errorMessage).join('; ')}`
  }
  return err instanceof Error ? err.message : String(err)
}

function defaultMessage(event: DomainEvent<any>): string {
  return `Evento ${event.type}: ${JSON.stringify(event.payload)}`
}

/**
 * Dueño de despachar cada evento del bus contra el roster de Pipeline vivo. No sabe nada de
 * GitHub, Slack ni viajes — todo eso vive en cómo cada app traduce su mundo a `DomainEvent`
 * y en qué Agents registra. Esto es el harness; el dominio lo trae quien lo usa.
 *
 * Es la fachada: qué corre lo decide `DispatchPlanner`, qué pasa frente a la ejecución de la task
 * `ExecutionCoordinator`, cómo se lanzan las corridas `RunLauncher`, y lo inyectado que nadie
 * leyó lo re-despacha `Redelivery`.
 */
export class Engine {
  readonly log = createLogger('agent-engine.engine')
  private readonly bus: EventBus
  readonly maxEventDepth: number
  private readonly planner: DispatchPlanner
  private readonly launcher: RunLauncher
  private readonly coordinator: ExecutionCoordinator
  private readonly redelivery: Redelivery
  private readonly retries: TransientRetries
  private readonly dispatchJournal?: DispatchJournal
  /** Las `dedupeKey` que se están despachando ahora: dos reintentos casi juntos no esperan a que
   *  el primero quede anotado. */
  private readonly inFlight = new Set<string>()
  /** Las notas (`ignore`, `log`) de las corridas de cada evento en despacho, por pipeline: van
   *  en su decisión al anotarlo. */
  private readonly notes = new Map<string, Map<string, { by: NoteAuthor; notes: StepNote[] }>>()
  /** Las capacidades enchufadas: la app también las pide (ej. el asistente de la web). */
  readonly capabilities: CapabilityInvoker
  /** Si está suscrito al bus (`start`): lo que publica una corrida se despacha solo. */
  private listening = false

  constructor(opts: EngineOptions) {
    this.bus = opts.bus
    this.maxEventDepth = opts.maxEventDepth ?? DEFAULT_MAX_EVENT_DEPTH
    this.dispatchJournal = opts.dispatchJournal
    const capabilities = new Capabilities(opts.capabilities ?? {}, opts.bus)
    this.capabilities = capabilities
    const classifier = opts.textClassifier ?? new CapabilityTextClassifier(capabilities)
    const { originLimits, originCost } = opts
    // Cada fuente, con los flujos default de las salidas de sus agentes (`DefaultFlowsSource`).
    const sources = [opts.pipelines].flat().map((source) => new DefaultFlowsSource(source))
    this.planner = new DispatchPlanner(sources, classifier, () => ({
      ...(originLimits ? { org: originLimits() } : {}),
      ...(originCost ? { originCost } : {}),
    }))
    // Una corrida que falló por infraestructura se reintenta más tarde (ver `TransientRetries`).
    this.launcher = new RunLauncher((event, pipelineId, error) =>
      this.retries.record(event, pipelineId, error),
    )
    this.coordinator = new ExecutionCoordinator({
      bus: opts.bus,
      planner: this.planner,
      launcher: this.launcher,
      executions: opts.executions,
      executionKey: opts.executionKey ?? scopeExecutionKey,
      formatMessage: opts.formatMessage ?? defaultMessage,
      redispatch: (unread, executionId) => this.redelivery.redispatch(unread, executionId),
      classifier,
      capabilities,
      ...(opts.limits === false ? {} : { limits: new ConcurrencyLimits() }),
      ...(opts.selfOriginated ? { selfOriginated: opts.selfOriginated } : {}),
      ...(opts.interruptReason ? { interruptReason: opts.interruptReason } : {}),
      ...(opts.revalidate ? { revalidate: opts.revalidate } : {}),
      onNote: (event, by, note) => this.addNote(event, by, note),
      listening: () => this.listening,
    })
    this.redelivery = new Redelivery({
      planner: this.planner,
      launcher: this.launcher,
      coordinator: this.coordinator,
    })
    this.retries = new TransientRetries({
      planner: this.planner,
      launcher: this.launcher,
      coordinator: this.coordinator,
    })
    // Lo que las ejecuciones interrumpidas por un reinicio recibieron sin leer (un store
    // persistente): se re-despacha igual que lo que deja una ejecución que cierra.
    for (const { executionId, events } of opts.executions?.takeOrphaned() ?? []) {
      this.redelivery.redispatch(events, executionId)
    }
  }

  get executions(): ExecutionStore | undefined {
    return this.coordinator.executions
  }

  /**
   * Suscribe el Engine a todo el bus. Llamalo una vez al bootear la app.
   *
   * A diferencia de una llamada directa a `dispatch`, acá no hay quien reciba la promesa —
   * por eso SE LA DEVOLVEMOS al handler en vez de descartarla con `void`: `EventBus.publish`
   * la junta con las de los demás handlers vía `Promise.allSettled` y agrupa cualquier
   * rechazo en un `AggregateError` que sí llega a quien llamó `publish`. Descartarla acá
   * (como hacía la versión anterior) dejaba un unhandled rejection cada vez que un `Agent`
   * con `provider` desconocido o un `HttpAction` con respuesta no-2xx tiraban — en Node eso
   * termina el proceso.
   */
  start(): Unsubscribe {
    this.listening = true
    const unsubscribe = this.bus.subscribe('*', (event) => this.dispatch(event))
    return () => {
      this.listening = false
      unsubscribe()
    }
  }

  /**
   * Evalúa los Pipelines contra `event` y corre los que matchean: TODAS las no-exclusive
   * matcheadas en paralelo (son independientes); si alguna matcheada es `exclusive`, en
   * cambio corre SÓLO la de mayor prioridad (menor `position`) entre las exclusive — MÁS
   * cualquier pipeline (exclusive o no) de prioridad todavía mayor que esa (position aún
   * menor), que no queda bloqueada por una exclusive de menor prioridad que ella misma.
   *
   * Con un `dispatchJournal`, cada evento queda anotado una vez al terminar el despacho: qué hizo
   * cada pipeline que lo escucha, el resultado y la ejecución que tocó — también si lo descartó el
   * tope de profundidad o si tiró.
   */
  @traced(dispatchTrace)
  async dispatch(event: DomainEvent<any>): Promise<DispatchOutcome> {
    if (event.depth >= this.maxEventDepth) {
      this.journal({ event, decisions: [], outcome: 'skipped' })
      return 'skipped'
    }
    const key = event.dedupeKey
    if (key !== undefined) {
      if (this.inFlight.has(key) || this.alreadyDispatched(key)) return this.duplicate(event, key)
      this.inFlight.add(key)
    }
    this.notes.set(event.id, new Map())
    try {
      return await this.dispatchOnce(event)
    } finally {
      if (key !== undefined) this.inFlight.delete(key)
      this.notes.delete(event.id)
    }
  }

  /** Una nota de una corrida: con el despacho de su evento en curso, va en la decisión al
   *  anotarlo; si ya terminó (una pausa que se reanudó, una corrida desacoplada), directo al
   *  journal. */
  private addNote(event: DomainEvent<any>, by: NoteAuthor, note: StepNote): void {
    const byPipeline = this.notes.get(event.id)
    if (byPipeline) {
      const notes = [...(byPipeline.get(by.pipelineId)?.notes ?? []), note]
      byPipeline.set(by.pipelineId, { by, notes })
      return
    }
    try {
      this.dispatchJournal?.note?.(event, by, note)
    } catch (err) {
      this.log.warn(`no se pudo anotar una nota de "${by.pipelineId}": ${errorMessage(err)}`)
    }
  }

  /** Si el journal ya tiene un despacho con esa clave. Un journal roto no corta el despacho. */
  private alreadyDispatched(key: string): boolean {
    try {
      return this.dispatchJournal?.dispatched?.(key) ?? false
    } catch (err) {
      this.log.warn(`no se pudo mirar si "${key}" ya se despachó: ${errorMessage(err)}`)
      return false
    }
  }

  /** Un reintento de algo ya despachado: queda anotado y no corre nada. */
  private async duplicate(event: DomainEvent<any>, key: string): Promise<DispatchOutcome> {
    const plan = await this.planner.refuse(`duplicado: "${key}" ya se despachó`)
    this.journal({ event, decisions: dispatchDecisions(plan, event), outcome: 'duplicate' })
    return 'duplicate'
  }

  private async dispatchOnce(event: DomainEvent<any>): Promise<DispatchOutcome> {
    let plan: DispatchPlan | undefined
    try {
      // Primero la ejecución de su task. Si corre y su paso activo acepta el evento, ya lo
      // recibió — antes de ceder el turno, así el paso no sale de su loop en el medio.
      const injected = this.coordinator.inject(event)
      if (injected) this.redelivery.rememberOrigin(event)
      plan = await this.planner.decide(event)
      // Antes de lanzar nada: un evento que resetea un `maxRuns` (un comentario humano) tiene que
      // dejar el contador en cero ANTES de que la corrida que él mismo dispara cuente.
      this.coordinator.resetRuns(
        event,
        plan.candidates.map((candidate) => candidate.pipeline),
      )
      // Si está pausada y el evento la despierta, se reanuda — recién acá, pegado a lanzar la
      // corrida: despertarla antes de `decide` dejaría una ejecución despierta sin quién la corra
      // si `decide` falla.
      const offer = injected ?? this.coordinator.wokenLate(event) ?? this.coordinator.wake(event)
      // Anotado ya, con lo previsto: una corrida de un agente dura minutos y el evento tiene que
      // verse mientras tanto. Al terminar se vuelve a anotar (mismo id) con lo que pasó.
      this.journal({
        event,
        decisions: dispatchDecisions(plan, event),
        outcome: plan.toRun.length > 0 ? 'dispatched' : offer ? 'injected' : 'skipped',
        ...(offer?.executionId ? { executionId: offer.executionId } : {}),
      })
      const outcome = await this.launcher.launch(plan.toRun, event, offer, (candidate) =>
        this.coordinator.resolveRunning(candidate, event, offer),
      )
      const executionId =
        outcome === 'skipped'
          ? undefined
          : (offer?.executionId ??
            this.coordinator.openedBy(event) ??
            this.coordinator.currentId(event))
      this.journal({
        event,
        decisions: dispatchDecisions(plan, event, this.notes.get(event.id)),
        outcome,
        ...(executionId ? { executionId } : {}),
      })
      return outcome
    } catch (err) {
      this.journal({
        event,
        decisions: plan ? dispatchDecisions(plan, event, this.notes.get(event.id)) : [],
        outcome: 'error',
        error: errorMessage(err),
      })
      throw err
    }
  }

  /** Anota el despacho en el journal, si hay. Un journal roto no corta el despacho. */
  private journal(entry: DispatchRecord): void {
    if (!this.dispatchJournal) return
    try {
      this.dispatchJournal.record(entry)
    } catch (err) {
      this.log.warn(`no se pudo anotar el evento "${entry.event.type}": ${errorMessage(err)}`, {
        'ia.event.id': entry.event.id,
      })
    }
  }

  /**
   * "¿Por qué corrió / no corrió?": qué haría cada pipeline que escucha `event`, con el mismo
   * criterio que `dispatch` (y las mismas `DispatchDecision` que anota su journal) — sin correr
   * nada ni anotarlo. Un `whenText` sí consulta al clasificador.
   */
  async explain(event: DomainEvent<any>): Promise<DispatchDecision[]> {
    return dispatchDecisions(await this.planner.plan(event), event)
  }

  /**
   * Las pausas vencidas se reanudan por su rama `timeout`, con un evento `execution.expired`, y
   * las corridas que fallaron por infraestructura y ya esperaron su backoff se reintentan. La app
   * lo llama cada tanto (ej. cada minuto): el engine no tiene reloj propio.
   */
  tick(now = Date.now()): void {
    this.coordinator.expireDue(now)
    this.retries.fire(now)
  }

  /** Cuántas corridas esperan reintentarse por un fallo de infraestructura. */
  get pendingRetries(): number {
    return this.retries.pending
  }

  /**
   * Las pipelines que corren para `event`, en el mismo orden y con el mismo criterio que
   * `dispatch` — sin correrlas. Para previsualizar (un dry-run, un test) sin duplicar la cascada.
   */
  select(event: DomainEvent<any>): Promise<Pipeline[]> {
    return this.planner.select(event)
  }
}
