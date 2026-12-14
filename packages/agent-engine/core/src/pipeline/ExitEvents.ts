import { createLogger } from '@ia-flow/telemetry'
import type { AgentRunResult } from '../agent/Agent.js'
import { deriveEvent } from '../events/DomainEvent.js'
import type { HandlerOrigin, ResolvedExit } from '../routing/ExitRoutes.js'
import { rememberOuterRun } from './ExitDelegation.js'
import type { MaxRuns } from './MaxRuns.js'
import type { InterruptionReport, PipelineExecutionContext, Runnable } from './Runnable.js'

/** Prefijo de los eventos con los que un agente anuncia cómo terminó: `agent.<id>.<salida>`. */
export const AGENT_EVENT_PREFIX = 'agent.'
/** Prefijo de los eventos de una pipeline sobre sí misma: `pipeline.<id>.exhausted`. */
export const PIPELINE_EVENT_PREFIX = 'pipeline.'

/** La salida con la que termina un agente que tiró: la decide el engine, nunca el modelo. */
export const FAILED_EXIT = 'failed'
/** La salida con la que termina un agente al que interrumpieron: la decide el engine. */
export const INTERRUPTED_EXIT = 'interrupted'
/** Las salidas que un agente no puede declarar: las publica el engine por él. */
export const RESERVED_AGENT_EXITS: readonly string[] = [FAILED_EXIT, INTERRUPTED_EXIT]
/** Lo que publica una pipeline cuando la task agotó su `maxRuns`: es de la pipeline (de su
 *  política), no del agente — agotarse no es algo que un agente elija ni le pase. */
export const EXHAUSTED = 'exhausted'

export const agentEventType = (agentId: string, exit: string): string =>
  `${AGENT_EVENT_PREFIX}${agentId}.${exit}`
export const exhaustedEventType = (pipelineId: string): string =>
  `${PIPELINE_EVENT_PREFIX}${pipelineId}.${EXHAUSTED}`

/** Lo que llevan todos: quién, dentro de qué pipeline y de qué ejecución. */
interface EventBase {
  pipeline: string
  execution?: string
}

/** `agent.<id>.<salida>`: eligió una salida. */
export interface AgentExitPayload extends EventBase {
  agent: string
  exit: string
  /** Lo que el modelo entregó en `submit_<salida>` (`{ report?, <idDestino>: input }`). */
  payload: Record<string, unknown>
  /** El resumen de su provider, si dejó uno. */
  summary?: string
  /** La pipeline que lo corre le puso destino a esta salida (su `routes.<agente>.<salida>`): lo
   *  que atiende en su propia ejecución. `false`: corre lo que el agente trae de base — lo que en
   *  v3 pasa a ser el flujo default de la salida, que escucha este evento. */
  claimed: boolean
}

/** `agent.<id>.failed`: su corrida tiró y el error no era de infraestructura. */
export interface AgentFailedPayload extends EventBase {
  agent: string
  exit: typeof FAILED_EXIT
  error: string
  /** Quién lo cubrió en la ejecución; `null`: nadie, la corrida falla. */
  handledBy: 'onError' | 'continueOnError' | null
  /** De qué nivel salió el `onError` que lo cubre (paso, pipeline, agente, proyecto); `null` si
   *  ninguno. Con `project`, lo corre el flujo implícito del proyecto (`projectFlowsOf`). */
  origin: HandlerOrigin | null
}

/** `agent.<id>.interrupted`: lo interrumpieron mientras corría (`ifRunning: 'interrupt'`). */
export interface AgentInterruptedPayload extends EventBase {
  agent: string
  exit: typeof INTERRUPTED_EXIT
  interruption: InterruptionReport
  /** De qué nivel salió su `onInterrupt`; `null` si ninguno. */
  origin: HandlerOrigin | null
}

/** `pipeline.<id>.exhausted`: la task agotó el tope de corridas de la pipeline. */
export interface PipelineExhaustedPayload extends EventBase {
  counter: string
  max: number
  /** El evento que agotó el tope, tal como llegó: lo que un aviso de `onExhausted` leía de él
   *  (`{{child}}`, `{{url}}`) un flujo lo lee de `trigger.payload`. */
  trigger: { type: string; payload: unknown }
}

/**
 * Publica cómo terminó cada agente de una pipeline, como eventos derivados del que la corre:
 * `agent.<id>.<salida>` después del `report` de la salida y antes de sus destinos,
 * `agent.<id>.failed` cuando tiró, `agent.<id>.interrupted` cuando lo cortaron, y
 * `pipeline.<id>.exhausted` cuando la task agotó su `maxRuns`.
 *
 * Nadie tiene que escucharlos: en esta pieza del core v3 son la señal, no la transición — los
 * destinos siguen corriendo en la misma ejecución, como siempre. Por eso publicar nunca tumba la
 * corrida: un suscriptor que falla queda en el log, el agente ya terminó. El evento nace con el
 * `executionId` de la corrida, así el engine no lo hace esperar a su propia ejecución
 * (`RunLauncher.detach`), y con `depth + 1`: cuenta para `maxEventDepth` como cualquier derivado.
 *
 * Sólo los agentes (`kind: 'agent'`) publican: la salida de un grupo es la transición de la
 * pipeline, y la de un miembro es su veredicto — ninguna de las dos es "cómo terminó un agente".
 */
export class ExitEvents {
  private readonly log = createLogger('agent-engine.pipeline')

  constructor(private readonly pipelineId: string) {}

  /** Después del `report` de `exit`, antes de sus destinos. */
  async exit(
    step: Runnable,
    output: unknown,
    exit: ResolvedExit,
    payload: Record<string, unknown>,
    ctx: PipelineExecutionContext,
  ): Promise<void> {
    if (step.kind !== 'agent') return
    const summary = (output as AgentRunResult | undefined)?.output?.summary
    await this.publish(
      ctx,
      agentEventType(idOf(step), exit.name),
      {
        ...this.base(ctx),
        agent: idOf(step),
        exit: exit.name,
        payload,
        ...(summary ? { summary } : {}),
        claimed: exit.origin === 'step',
      } satisfies AgentExitPayload,
      // Su flujo default, si lo despachan ahora, corre los destinos con ESTA corrida.
      { step },
    )
  }

  /** Cuando un agente tiró y el error es suyo (no un transitorio que el engine reintenta). */
  async failed(
    step: Runnable,
    error: Error,
    handledBy: AgentFailedPayload['handledBy'],
    origin: HandlerOrigin | null,
    ctx: PipelineExecutionContext,
  ): Promise<void> {
    if (step.kind !== 'agent') return
    await this.publish(
      ctx,
      agentEventType(idOf(step), FAILED_EXIT),
      {
        ...this.base(ctx),
        agent: idOf(step),
        exit: FAILED_EXIT,
        error: error.message,
        handledBy,
        origin,
      } satisfies AgentFailedPayload,
      { step, error },
    )
  }

  /** Cuando a un agente lo interrumpieron: con lo que queda en `steps.interruption`. */
  async interrupted(
    step: Runnable,
    interruption: InterruptionReport,
    origin: HandlerOrigin | null,
    ctx: PipelineExecutionContext,
  ): Promise<void> {
    if (step.kind !== 'agent') return
    await this.publish(
      ctx,
      agentEventType(idOf(step), INTERRUPTED_EXIT),
      {
        ...this.base(ctx),
        agent: idOf(step),
        exit: INTERRUPTED_EXIT,
        interruption,
        origin,
      } satisfies AgentInterruptedPayload,
      { step },
    )
  }

  /** Cuando la task agotó el `maxRuns` de la pipeline, antes de su `onExhausted`. */
  async exhausted(maxRuns: MaxRuns, ctx: PipelineExecutionContext): Promise<void> {
    await this.publish(ctx, exhaustedEventType(this.pipelineId), {
      ...this.base(ctx),
      counter: maxRuns.counter,
      max: maxRuns.max,
      trigger: { type: ctx.event.type, payload: ctx.event.payload },
    } satisfies PipelineExhaustedPayload)
  }

  private base(ctx: PipelineExecutionContext): EventBase {
    return {
      pipeline: this.pipelineId,
      ...(ctx.execution ? { execution: ctx.execution.id } : {}),
    }
  }

  private async publish(
    ctx: PipelineExecutionContext,
    type: string,
    payload: Record<string, unknown>,
    /** Con esto, el flujo implícito que despache el evento ahora corre con ESTA corrida. */
    remember?: { step: Runnable; error?: Error },
  ): Promise<void> {
    const event = deriveEvent(ctx.event, type, payload, {
      ...(ctx.execution ? { executionId: ctx.execution.id } : {}),
    })
    if (remember) rememberOuterRun(event, { ctx, ...remember })
    try {
      await ctx.bus.publish(event)
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      this.log.warn(`${this.pipelineId}: no se pudo publicar ${type} — ${message}`, {
        'ia.event.type': type,
      })
    }
  }
}

const idOf = (step: Runnable): string => step.id ?? ''
