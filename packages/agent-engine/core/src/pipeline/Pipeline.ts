import { createLogger, traced } from '@ia-flow/telemetry'
import type { Agent } from '../agent/Agent.js'
import type { ConditionalProps } from '../condition/Conditional.js'
import { EventFilter, type EventFilterProps } from '../condition/EventFilter.js'
import type { TextClassifier, WhenText } from '../condition/TextClassifier.js'
import type { SupersedeRule } from '../engine/ExecutionStore.js'
import type { DomainEvent } from '../events/DomainEvent.js'
import type {
  ExitDefaults,
  ExitRoutes,
  ProjectDefaults,
  ResolvedExit,
  ResolvedRoutes,
} from '../routing/ExitRoutes.js'
import { renderText } from '../template/Template.js'
import type { Pause } from './actions/Pause.js'
import { Checkpoints } from './Checkpoints.js'
import type { ImplicitFlow } from './ExitDelegation.js'
import { ExitEvents } from './ExitEvents.js'
import { MaxRuns, type MaxRunsProps } from './MaxRuns.js'
import { PipelineGraph } from './PipelineGraph.js'
import { PipelineTrigger } from './PipelineTrigger.js'
import {
  ERROR_STEP,
  type InterruptionReport,
  type PipelineExecutionContext,
  type Runnable,
} from './Runnable.js'
import { StepRunner } from './StepRunner.js'
import { pipelineTrace } from './tracing.js'

/**
 * Por dónde sigue una pipeline pausada. Serializable a propósito (ids e índices, no objetos):
 * es lo que un store persistente guarda para reanudar después de un reinicio.
 */
export interface Checkpoint {
  pipelineId: string
  /** La `PauseAction` que la cortó. */
  pauseId: string
  /** El índice de `do[]` desde el que sigue, después de correr la rama. */
  resumeAt: number
  /** `ctx.steps` al pausarse. */
  steps: Record<string, unknown>
  /** La forma de `do[]` al pausarse: si la pipeline cambió mientras esperaba, `resumeAt`
   *  apuntaría a otro paso — reanudar falla en vez de repetir o saltear pasos. */
  shape: string
  /** La fuente de la pipeline (`PipelineSource.id`): se reanuda ahí, no en otra que tenga una
   *  pipeline con el mismo id. */
  sourceId?: string
  /** El scope del evento, para el evento con el que vence (`execution.expired`). */
  scope?: Record<string, unknown>
  /** El payload del evento de la corrida al pausarse: el de `execution.expired` lo lleva, así lo
   *  que corre al vencer (o al retomar tras un reinicio) ve la task igual que la corrida que
   *  pausó — un `update_issue` sabe qué issue es. */
  payload?: unknown
  /**
   * Lo que el paso `pauseId` necesita para seguir DONDE QUEDÓ en vez de empezar de nuevo: la
   * conversación de un agente que espera un evento (`wait_for_event`), o la que guardaba mientras
   * corría cuando el proceso murió. Opaco para el engine (lo arma y lo lee el provider).
   */
  state?: unknown
  /** La rama por la que ya despertó `pauseId` (la anota la ejecución al reanudarse): si el proceso
   *  muere antes de que otro paso guarde su progreso, se retoma por esa misma rama — no por
   *  `timeout`, ni se pierde. Lo que la rama ya había hecho puede correr dos veces. */
  branch?: string
  /** Qué pasó mientras tanto, para quien retoma (ej. el runner se reinició). */
  note?: string
  /** Cuántas veces ya se retomó tras un reinicio: el store deja de reintentar pasado un tope. */
  attempts?: number
  /** Cuándo se guardó (ISO). */
  savedAt?: string
}

/** Reanudar una pipeline pausada por una rama de su pausa. */
export interface Resumption {
  checkpoint: Checkpoint
  branch: string
}

/** Por qué corrió un paso — queda en su span (`ia.step.via`): `do` (en orden), `exit:<salida>`,
 *  `report:<salida>`, `onError` u `onError.report`. */
export type StepVia = string

/** Cómo terminó un paso que corrió: su salida (y la del agente, si eligió una, y la pausa si él o
 *  un destino de su salida pausó), o el error que cubrió un `onError`/`continueOnError`. Un error
 *  sin cubrir no llega acá: se propaga. */
export type StepRun =
  | {
      output: unknown
      exit?: { exit: ResolvedExit; payload: Record<string, unknown> }
      paused?: Pause
      /** Lo interrumpieron mientras corría: no siguió sus salidas, corrió su `onInterrupt`. */
      interrupted?: InterruptionReport
    }
  | { error: Error; handledBy: 'onError' | 'continueOnError' }

/** Si una condición lee lo que dejaron otros pasos (`steps.*`): no se puede evaluar antes de correr. */
const readsSteps = (condition: { field: string; valueFrom?: string }) =>
  [condition.field, condition.valueFrom].some(
    (path) => path === 'steps' || path?.startsWith('steps.'),
  )

const noStepRuns = (reasons: string[]) =>
  reasons.length > 0 ? `ningún paso corre — ${reasons.join(' · ')}` : undefined

export type IfRunning = 'wait' | 'skip' | 'interrupt'
export type IfPaused = 'supersede' | 'wait'
export type IfQueued = 'replace' | 'keep' | 'merge'
export type IfInjected = 'run' | 'skip'
/** Un modo de `ifQueued` para los eventos que pasan el filtro (ver `PipelineProps.ifQueued`). */
export interface IfQueuedRule extends EventFilterProps {
  mode: IfQueued
}

/** Un filtro de `interruptOn`, con su propio motivo (ver `PipelineProps.interruptReason`). */
export interface InterruptFilterProps extends EventFilterProps {
  /** Qué pasó, en palabras, cuando ESTE filtro interrumpe. Gana sobre `interruptReason`. */
  reason?: string
}

export interface PipelineProps extends ConditionalProps, ExitDefaults {
  id: string
  /** Tipos de DomainEvent que este pipeline escucha — al menos uno. */
  on: string[]
  /**
   * Filtro sobre `event.scope` — cada clave presente acá tiene que matchear EXACTO en el
   * evento (fail-closed, igual que `Pipeline.matchesScope` de engine-v2, pero genérico:
   * cualquier clave de scope, no sólo projectId/repoName). Ausente = sin restricción.
   */
  scope?: Record<string, unknown>
  enabled?: boolean
  position?: number
  /** Si matchea, impide que corran los pipelines de menor prioridad para este evento. */
  exclusive?: boolean
  /** Los pasos de `do` son ALTERNATIVAS: corre sólo el primero cuyo `when`/`whenText` pasa, y al
   *  reanudar una pausa de ese paso no sigue con los demás. Para una pipeline que elige un agente
   *  por paso (uno por columna, tipo o repo) sin que dos corran para el mismo evento. */
  firstMatch?: boolean
  /**
   * Qué hacer si la task del evento ya tiene una ejecución corriendo (una task nunca corre dos a
   * la vez) y su paso activo no aceptó el evento (`AgentDefinitionProps.injects`). Sólo aplica a
   * pipelines con agentes y a un `Engine` con `executions`:
   * - `wait` (default): espera a que termine y corre después.
   * - `skip`: lo descarta.
   * - `interrupt`: como `wait`, pero además le avisa al agente que está corriendo que viene esta
   *   regla (`Execution.interrupt`): cede su turno, no sigue sus salidas, corre su `onInterrupt`
   *   y ésta arranca apenas cierra. Para reglas que dejan viejo lo que se está haciendo (la
   *   tarjeta cambió de columna). Un evento del propio sistema (`EngineOptions.selfOriginated`)
   *   no interrumpe: espera. Es el único modo que también aplica a una pipeline SIN agentes (una
   *   reacción, que no abre ejecución): corta al agente y corre en el acto, sin esperar turno.
   */
  ifRunning?: IfRunning
  /**
   * Con `ifRunning: 'interrupt'`: QUÉ eventos de esta pipeline interrumpen (`{ on, when }`); los
   * demás esperan como `wait`. Para una pipeline que escucha varios eventos y sólo uno significa
   * "cambió todo" — ej. la de la columna Build corre por un cambio de status (interrumpe) y por la
   * edición de otro campo de la card (espera). Sin esto, todos interrumpen.
   */
  interruptOn?: InterruptFilterProps[]
  /**
   * Qué pasó, en palabras, cuando esta pipeline interrumpe: lo lee el agente en el aviso y queda en
   * `steps.interruption.reason`. Plantilla contra el payload del evento (`{{label}}`, `{{to}}`).
   * Gana sobre `EngineOptions.interruptReason` (el de todo el engine); el `reason` del filtro de
   * `interruptOn` que matcheó gana sobre éste. Vacía al renderizar, cae al siguiente.
   */
  interruptReason?: string
  /**
   * Qué hacer si, cuando le toca correr, la task tiene una ejecución PAUSADA (esperando el CI, un
   * review…). Sólo aplica a pipelines con agentes y a un `Engine` con `executions`:
   * - `supersede` (default): corre ya y la pausa queda reemplazada — esta corrida lee el estado
   *   nuevo. Para reglas que traen trabajo nuevo (un CI rojo, la tarjeta vuelta a Build).
   * - `wait`: espera a que la pausa termine (despierte o venza) y corre después. Para reglas que
   *   pueden no hacer nada (un triage de comentarios): reemplazarla se llevaría puesta la espera
   *   aunque no haya nada que hacer, y nadie seguiría desde ahí.
   */
  ifPaused?: IfPaused
  /**
   * Qué hacer si esta pipeline ya tiene una corrida ESPERANDO turno en la task (la task está
   * ocupada y todavía no arrancó). Sólo aplica a pipelines con agentes y a un `Engine` con
   * `executions`; la que ya corre nunca se toca:
   * - `replace` (default): esta corrida reemplaza a la que esperaba — dos cambios de status
   *   seguidos corren una vez, con el último evento.
   * - `keep`: se encola detrás. Para reglas donde cada evento importa (un comentario que el
   *   agente no inyecta): reemplazar perdería el anterior.
   * - `merge`: se suma a la que esperaba. Corren en UNA ejecución: la primera es el disparador
   *   (`ctx.event`) y las demás le llegan al inbox, en orden, como si se las hubieran inyectado.
   *   Para comentarios que llegan seguidos: N comentarios en cola corren un agente, no N.
   *
   * Una lista (`IfQueuedRule`) decide por evento: el primer filtro que pasa da el modo, y cada
   * regla es un carril de cola propio — una corrida sólo reemplaza o se suma a otra de su mismo
   * carril. Para una pipeline que junta razones con colas distintas (comentarios `keep`, cambios
   * de status `replace`). Lo que no pasa ninguna, `replace` en el carril de la pipeline.
   */
  ifQueued?: IfQueued | IfQueuedRule[]
  /**
   * Una pipeline que corre directo (sin agentes, sin ejecución) corre aunque el evento lo haya
   * recibido la ejecución de su task (inyectado a su paso activo, o despertando su pausa): `run`,
   * el default. `skip` no corre en ese caso — para un intérprete que emite el pedido de un agente:
   * si el agente que corre ya lo leyó, pedírselo a otro sería hacerlo dos veces.
   */
  ifInjected?: IfInjected
  /**
   * Las pipelines (por id) cuyo trabajo hace también ésta en la misma task. Mientras una corrida
   * de ésta espera turno, una corrida de ésas que también espera no arranca — haya llegado antes o
   * después —: dos eventos que piden lo mismo (el review devolvió la card a Build y además el PR
   * quedó en conflicto) corren un agente, no dos. La que ya corre nunca se toca. Igual que
   * `ifQueued`, sólo con agentes y un `Engine` con `executions`. En vez de un id, un filtro
   * (`{ on, when }`) sobre el evento de la otra corrida: deja sin efecto sólo las que pasan (ej. la
   * `reason: pr_conflict` de la misma pipeline), sea de la pipeline que sea.
   */
  supersedes?: (string | EventFilterProps)[]
  do: Runnable[]
  /**
   * Overrides de rutas por agente (clave: el `id` del agente) — el nivel "paso" de la cascada.
   * Cambiar el `to` de una salida, eliminarla con `null`, o cambiar su `onError`/`report`.
   * Nunca crear una salida que el agente no declara.
   */
  routes?: Record<string, ExitRoutes>
  /**
   * Tope de corridas por task (ver `MaxRuns`): pasado `max`, en vez de la pipeline corre
   * `onExhausted`. Lo cuenta el engine al arrancar cada corrida — un loop entre agentes pasa por
   * eventos, y ningún grafo lo puede acotar. Una lista son varios topes, cada uno con su contador
   * (distinto) y su `counts`: uno por razón de una pipeline que junta varias.
   */
  maxRuns?: MaxRunsProps | MaxRunsProps[]
  /** Es el flujo default de una salida (`defaultFlowsOf`): lo arma el engine, no una fuente. */
  implicit?: ImplicitFlow
}

/**
 * Filtra eventos y recorre su `do`, acumulando el output de cada paso nombrado en `ctx.steps`.
 *
 * Los pasos corren en orden, salvo los que son DESTINO de alguna ruta: esos sólo corren cuando
 * un agente elige la salida que lleva a ellos, con el input que el agente entregó. Al elegir una
 * salida corre primero su `report` (el cierre del turno) y después sus destinos en orden — el
 * orden importa: el siguiente agente tiene que ver ese comentario.
 *
 * Todo el cableado se valida al construir (`PipelineGraph`): salidas sin destino, overrides de
 * salidas o agentes que no existen, ciclos entre agentes, claves repetidas en un `submit_*`. Qué
 * eventos la arrancan es su `PipelineTrigger`; cada paso lo corre su `StepRunner`, y por dónde
 * sigue una pausa lo guarda `Checkpoints`.
 */
export class Pipeline {
  readonly log = createLogger('agent-engine.pipeline')
  readonly id: string
  readonly trigger: PipelineTrigger
  readonly position: number
  readonly exclusive: boolean
  readonly firstMatch: boolean
  readonly ifRunning: IfRunning
  private readonly interruptFilters?: Array<{ filter: EventFilter; reason?: string }>
  private readonly interruptReasonTemplate?: string
  readonly ifPaused: IfPaused
  /** El modo de `ifQueued` sin reglas (o el de lo que no pasa ninguna): ver `queueFor`. */
  readonly ifQueued: IfQueued
  private readonly queueRules: { filter: EventFilter; mode: IfQueued }[]
  readonly supersedes: readonly SupersedeRule[]
  readonly ifInjected: IfInjected
  readonly do: Runnable[]
  readonly defaults: ExitDefaults
  /** Sus topes de corridas (`maxRuns`), en orden. */
  readonly budgets: MaxRuns[]
  readonly implicit?: ImplicitFlow
  private readonly graph: PipelineGraph
  private readonly runner: StepRunner
  private readonly events: ExitEvents
  private readonly checkpoints: Checkpoints

  constructor(props: PipelineProps) {
    this.id = props.id
    this.trigger = new PipelineTrigger({
      on: props.on,
      when: props.when,
      ...(props.whenText ? { whenText: props.whenText } : {}),
      scope: props.scope,
      enabled: props.enabled,
    })
    this.position = props.position ?? 0
    this.exclusive = props.exclusive ?? false
    this.firstMatch = props.firstMatch ?? false
    this.ifRunning = props.ifRunning ?? 'wait'
    this.interruptFilters = props.interruptOn?.map(({ reason, ...filter }) => ({
      filter: new EventFilter(filter),
      ...(reason ? { reason } : {}),
    }))
    if (props.interruptReason) this.interruptReasonTemplate = props.interruptReason
    this.ifPaused = props.ifPaused ?? 'supersede'
    const ifQueued = props.ifQueued ?? 'replace'
    this.ifQueued = Array.isArray(ifQueued) ? 'replace' : ifQueued
    this.queueRules = Array.isArray(ifQueued)
      ? ifQueued.map(({ mode, ...filter }) => ({ filter: new EventFilter(filter), mode }))
      : []
    this.ifInjected = props.ifInjected ?? 'run'
    this.supersedes = (props.supersedes ?? []).map((rule) =>
      typeof rule === 'string' ? rule : new EventFilter(rule),
    )
    // `steps.error` es lo que ve un `onError` (`StepError`): un paso con ese id lo pisaría.
    if (props.do.some((step) => step.id === ERROR_STEP)) {
      throw new Error(`Pipeline(${props.id}): "${ERROR_STEP}" es un id de paso reservado`)
    }
    this.do = props.do
    this.defaults = {
      onError: props.onError,
      onInterrupt: props.onInterrupt,
      report: props.report,
    }
    this.graph = new PipelineGraph({
      pipelineId: this.id,
      do: this.do,
      defaults: this.defaults,
      stepRoutes: props.routes ?? {},
    })
    this.events = new ExitEvents(this.id)
    this.runner = new StepRunner(this.id, this.graph, this.defaults, this.events)
    this.budgets = budgetsOf(this.id, props.maxRuns)
    if (props.implicit) this.implicit = props.implicit
    this.checkpoints = new Checkpoints(this.id, this.do, this.graph)
  }

  /** El gate semántico de la pipeline, si tiene. */
  get whenText(): WhenText | undefined {
    return this.trigger.whenText
  }

  /** Por qué su `whenText` no la deja correr para `event` (ver `Conditional.explainText`). */
  explainText(event: DomainEvent<any>, classifier: TextClassifier | undefined) {
    const payload = typeof event.payload === 'object' && event.payload !== null ? event.payload : {}
    return this.trigger.explainText(payload, classifier, event)
  }

  /**
   * Por qué NINGÚN paso de `do` correría para `event` (su `when` y su `whenText`), o `undefined` si
   * alguno corre — o si no se puede saber antes de correr: un `when` que lee `steps.*` depende de
   * lo que dejen los pasos anteriores y cuenta como que corre. Lo usa el planner para que una
   * pipeline sin nada que hacer no cuente como que corrió: si no, una `exclusive` reemplazaba la
   * pausa de la task (`ifPaused: supersede`) antes de que su paso dijera que no (ia-flow#330).
   * El veredicto del `whenText` queda en la cache del evento: el `StepRunner` no vuelve a preguntar.
   */
  async explainSteps(
    event: DomainEvent<any>,
    classifier: TextClassifier | undefined,
  ): Promise<string | undefined> {
    const payload = typeof event.payload === 'object' && event.payload !== null ? event.payload : {}
    const subject = { ...payload, steps: {} }
    const reasons: string[] = []
    for (const step of this.do) {
      if (this.graph.routed.has(step)) continue
      if (step.when.some((condition) => condition.leaves().some(readsSteps))) return undefined
      const reason =
        step.explainConditions(subject) ?? (await step.explainText(payload, classifier, event))
      if (!reason) return undefined
      reasons.push(`${step.id ?? 'paso'}: ${reason}`)
    }
    return noStepRuns(reasons)
  }

  /**
   * Como `explainSteps`, sólo con el `when` de cada paso (sincrónico, sin modelo): lo que vuelve a
   * mirar una regla que esperó su turno (`Revalidation`). Un paso con `whenText` cuenta como que
   * corre: su texto no cambió mientras esperaba.
   */
  explainStepConditions(event: DomainEvent<any>): string | undefined {
    const payload = typeof event.payload === 'object' && event.payload !== null ? event.payload : {}
    const subject = { ...payload, steps: {} }
    const reasons: string[] = []
    for (const step of this.do) {
      if (this.graph.routed.has(step)) continue
      if (step.when.some((condition) => condition.leaves().some(readsSteps))) return undefined
      const reason = step.explainConditions(subject)
      if (!reason) return undefined
      reasons.push(`${step.id ?? 'paso'}: ${reason}`)
    }
    return noStepRuns(reasons)
  }

  /** Qué hace una corrida por `event` si ya hay otra esperando turno en su carril (`ifQueued`):
   *  el modo, y el carril si es el de una regla (`<id>#<índice>`). */
  queueFor(event: DomainEvent<any>): { ifQueued: IfQueued; queue?: string } {
    const index = this.queueRules.findIndex(({ filter }) => filter.matches(event))
    const rule = this.queueRules[index]
    return rule
      ? { ifQueued: rule.mode, queue: `${this.id}#${index}` }
      : { ifQueued: this.ifQueued }
  }

  /** Si `event` interrumpe a la ejecución que corre en su task (`ifRunning` + `interruptOn`). */
  interrupts(event: DomainEvent<any>): boolean {
    if (this.ifRunning !== 'interrupt') return false
    return this.interruptFilters?.some(({ filter }) => filter.matches(event)) ?? true
  }

  /**
   * El motivo propio de esta pipeline al interrumpir por `event`: el `reason` del primer filtro de
   * `interruptOn` que matchea y tiene uno, si no `interruptReason`, renderizados contra el payload.
   * `undefined` (o vacío al renderizar): que decida el engine (`EngineOptions.interruptReason`).
   */
  interruptReasonFor(event: DomainEvent<any>): string | undefined {
    const own = this.interruptFilters?.find(({ filter, reason }) => reason && filter.matches(event))
    const payload = typeof event.payload === 'object' && event.payload !== null ? event.payload : {}
    for (const template of [own?.reason, this.interruptReasonTemplate]) {
      const text = template ? renderText(template, payload).trim() : ''
      if (text) return text
    }
    return undefined
  }

  /**
   * Lo que corre en vez de la pipeline cuando su `maxRuns` se agotó para la task: publica
   * `pipeline.<id>.exhausted` y corre los pasos de `onExhausted`, en orden (acciones: avisar,
   * bloquear). Devuelve `ctx.steps`, como `execute`.
   */
  async exhaust(
    ctx: PipelineExecutionContext,
    budget: MaxRuns | undefined = this.maxRuns,
  ): Promise<Record<string, unknown>> {
    if (budget) await this.events.exhausted(budget, ctx)
    for (const step of budget?.onExhausted ?? []) {
      if (await this.runner.run(step, undefined, ctx, 'onExhausted')) {
        throw new Error(`Pipeline(${this.id}): un paso de \`onExhausted\` no puede pausar`)
      }
    }
    return ctx.steps
  }

  /** Su primer tope de corridas (el único, si `maxRuns` no es una lista). */
  get maxRuns(): MaxRuns | undefined {
    return this.budgets[0]
  }

  /** Tipos de DomainEvent que escucha. */
  get on(): string[] {
    return this.trigger.on
  }

  /** Si cada corrida tiene que ser una ejecución: corre agentes, o puede pausarse (una pausa
   *  sólo existe dentro de una ejecución). */
  get needsExecution(): boolean {
    return this.graph.needsExecution
  }

  /** Los pasos que eligen salidas (agentes y grupos), de `do[]` y de las rutas de la pipeline. */
  get agents(): Runnable[] {
    return this.graph.agents
  }

  /** Las rutas efectivas de un agente en esta pipeline, con el origen de cada una. Con
   *  `project`, el `onError`/`onInterrupt` que nadie de la cascada define son los del proyecto. */
  routesOf(agentId: string, project?: ProjectDefaults): ResolvedRoutes {
    return this.graph.routesOf(agentId, project)
  }

  // `DomainEvent<any>`, no el `DomainEvent` a secas (que resuelve a `DomainEvent<Record<string,
  // unknown>>`): el Engine/Pipeline no le exige forma al payload de cada evento — eso es cosa
  // de cada Agent tipado que lo consume — así que forzar el genérico por defecto acá rechazaría
  // cualquier evento creado con un payload propio (`createEvent<GithubIssuePayload>(...)`).
  matches(event: DomainEvent<any>): boolean {
    return this.trigger.matches(event)
  }

  /** Por qué esta pipeline NO corre para `event`, o `undefined` si matchea — lo que queda en la
   *  traza del evento para cada regla que no corrió. */
  explainMismatch(event: DomainEvent<any>): string | undefined {
    return this.trigger.explainMismatch(event)
  }

  /**
   * Corre `this.do` en orden; cada paso puede leer `ctx.steps` de los anteriores. Un paso
   * saltado (`shouldRun` false) no deja rastro en `ctx.steps`. Un error frena el Pipeline
   * salvo que haya un `onError` que lo maneje (del paso — o la cascada completa, si es un
   * agente —, de la pipeline o del proyecto) o el paso tenga `continueOnError`.
   */
  @traced(pipelineTrace)
  async execute(
    ctx: PipelineExecutionContext,
    from?: Resumption,
  ): Promise<Record<string, unknown>> {
    const runCtx: PipelineExecutionContext = {
      ...ctx,
      ...(from
        ? { steps: { ...resumedSteps(from.checkpoint.steps), ...ctx.steps }, resumed: true }
        : {}),
      pipelineId: this.id,
      routesFor: (step) => (step.exitRoutes !== undefined ? this.graph.resolve(step) : undefined),
    }
    runCtx.runStep = async (step, via, options = {}) => {
      const ctx = options.as ?? runCtx
      if (await this.runner.run(step, options.input, ctx, via, options.handleErrors ?? false)) {
        throw new Error(`Pipeline(${this.id}): "${via}" no puede pausar la ejecución`)
      }
    }
    let resumeAt = 0
    if (from) {
      // Reanudar: primero la rama que la despertó (con el evento que la despertó en
      // `steps.<pausa>`), después el resto de `do[]` desde donde se había cortado. Un paso que
      // pausó a mitad de camino (un agente que espera) retoma con su `state`.
      const targets = this.checkpoints.resume(from)
      const { checkpoint, branch } = from
      runCtx.steps[checkpoint.pauseId] = { branch, event: ctx.event.payload }
      runCtx.resume = {
        step: checkpoint.pauseId,
        branch,
        event: ctx.event,
        state: checkpoint.state,
        ...(checkpoint.note ? { note: checkpoint.note } : {}),
        ...(checkpoint.attempts ? { attempts: checkpoint.attempts } : {}),
      }
      for (const target of targets) {
        this.anchor(runCtx, target, checkpoint.resumeAt)
        const paused = await this.runner.run(target, undefined, runCtx, `resume:${branch}`)
        delete runCtx.resume
        if (paused) return this.checkpoints.save(runCtx, paused, checkpoint.resumeAt)
        if (runCtx.execution?.interruption) return runCtx.steps
      }
      resumeAt = checkpoint.resumeAt
    }
    for (let index = resumeAt; index < this.do.length; index++) {
      const step = this.do[index] as Runnable
      if (this.graph.routed.has(step)) continue
      this.anchor(runCtx, step, index + 1)
      const { ran, paused } = await this.runner.attempt(step, undefined, runCtx, 'do')
      // `firstMatch`: lo que sigue a una alternativa que corrió no corre, tampoco al reanudarla.
      if (paused) {
        return this.checkpoints.save(runCtx, paused, this.firstMatch ? this.do.length : index + 1)
      }
      // Interrumpida: su `onInterrupt` ya corrió (`StepRunner`), lo que sigue es de la que viene.
      if (runCtx.execution?.interruption) break
      if (ran && this.firstMatch) break
    }
    return runCtx.steps
  }

  /** Si el proceso muere mientras `step` (un paso de `do[]`, o el que se retoma) guarda su
   *  progreso, la ejecución sabe retomarlo ahí y seguir desde `resumeAt`. Un paso anidado (el
   *  destino de una salida) no guarda: no hay cómo seguir la lista de destinos a medias. */
  private anchor(ctx: PipelineExecutionContext, step: Runnable, resumeAt: number): void {
    // La alternativa elegida de un `choose` guarda como si fuera el paso: al retomarla, el grafo la
    // encuentra por su id y lo que sigue es lo que seguía al `choose`.
    const anchored = new Set([step, ...(step.alternatives ?? [])])
    ctx.saveProgress = (from, state) => {
      if (anchored.has(from)) this.checkpoints.progress(ctx, from, resumeAt, state)
    }
  }
}

/** Los topes de `maxRuns`: uno, o una lista con contadores distintos. */
function budgetsOf(pipelineId: string, props: PipelineProps['maxRuns']): MaxRuns[] {
  const budgets = (Array.isArray(props) ? props : props ? [props] : []).map(
    (budget) => new MaxRuns(pipelineId, budget),
  )
  const counters = budgets.map((budget) => budget.counter)
  const repeated = counters.find((counter, i) => counters.indexOf(counter) !== i)
  if (repeated !== undefined) {
    throw new Error(
      `Pipeline(${pipelineId}): dos maxRuns con el contador "${repeated}" — con varios, cada uno lleva su counter`,
    )
  }
  return budgets
}

export { isAgent } from './isAgent.js'

/** Los `steps` de un checkpoint, sin un `steps.error` que haya quedado: es del `onError` que lo
 *  atendió, no de la corrida que se reanuda. */
function resumedSteps(steps: Record<string, unknown>): Record<string, unknown> {
  const { [ERROR_STEP]: _error, ...rest } = steps
  return rest
}
