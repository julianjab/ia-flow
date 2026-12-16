import { createLogger } from '@ia-flow/telemetry'
import type { ConditionRow } from '../../condition/Condition.js'
import { type DomainEvent, deriveEvent } from '../../events/DomainEvent.js'
import { render, templateRoot } from '../../template/Template.js'
import { type PipelineExecutionContext, Runnable, type RunnableProps } from '../Runnable.js'

export interface EmitStepProps extends RunnableProps {
  /** El tipo del evento; admite `{{...}}`. */
  type: string
  payload?: unknown
  /** Sin esto, el evento hereda el scope del que lo originó. */
  scope?: unknown
  /** Una lista (`'{{steps.dependents}}'`): un evento por elemento, que las plantillas ven como
   *  `item`. */
  forEach?: string
  /** El payload entero del evento de la corrida, con `payload` encima: el derivado sigue siendo
   *  "sobre la task" (su card, su PR, quién lo hizo) sin listar cada campo. */
  inherit?: boolean
  /**
   * Publica y sigue, sin esperar lo que el evento dispara y sin la ejecución de la corrida: lo que
   * corre por él espera su turno en la task como un evento de afuera (no anidado). Para emitir el
   * pedido de trabajo de un agente desde un intérprete, o desde una ejecución de la misma task. Un
   * error de lo que dispara va al log, no a este paso.
   */
  detach?: boolean
  /** Lo que el evento tiene que seguir cumpliendo cuando lo que dispara tome su turno
   *  (`DomainEvent.guard`): típicamente el `when` de este mismo paso. */
  guard?: ConditionRow[]
}

const log = createLogger('agent-engine.pipeline')

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** El payload del padre con `own` encima. Si el padre se veía a sí mismo bajo `event.payload` (el
 *  espejo que arma una app para sus prompts), el espejo se rehace con lo nuevo. */
function inherited(parent: unknown, own: unknown): unknown {
  if (!isRecord(parent) || !isRecord(own)) return own
  const merged = { ...parent, ...own }
  const mirror = parent.event
  if ('event' in own || !isRecord(mirror) || !('payload' in mirror)) return merged
  const { event: _, ...fields } = merged
  return { ...fields, event: { ...mirror, payload: fields } }
}

/**
 * El paso `emit` del YAML: publica un evento derivado con el tipo, el payload y el scope
 * resueltos al correr — uno solo, o uno por elemento de `forEach`. Devuelve lo que publicó.
 */
export class EmitStep extends Runnable {
  private readonly props: EmitStepProps

  constructor(props: EmitStepProps) {
    super(props)
    this.props = props
  }

  async run(ctx: PipelineExecutionContext): Promise<unknown> {
    const { forEach } = this.props
    if (forEach === undefined) return this.publish(ctx, templateRoot(ctx))
    const items = render(forEach, templateRoot(ctx)) ?? []
    if (!Array.isArray(items)) {
      throw new Error(`${this.id ?? 'emit'}: forEach no es una lista (${forEach})`)
    }
    const events: DomainEvent<unknown>[] = []
    for (const item of items) events.push(await this.publish(ctx, templateRoot(ctx, { item })))
    return events
  }

  private async publish(
    ctx: PipelineExecutionContext,
    root: Record<string, unknown>,
  ): Promise<DomainEvent<unknown>> {
    const type = String(render(this.props.type, root))
    const { detach, guard } = this.props
    const own = this.props.payload === undefined ? {} : (render(this.props.payload, root) ?? {})
    const payload = this.props.inherit ? inherited(ctx.event.payload, own) : own
    const scope = this.props.scope === undefined ? undefined : render(this.props.scope, root)
    const event = deriveEvent(ctx.event, type, payload, {
      ...(scope ? { scope: scope as Record<string, unknown> } : {}),
      // Nace adentro de esta ejecución: el engine no la hace esperar por ella misma. Desacoplado,
      // en cambio, espera su turno como uno de afuera.
      ...(detach ? { detached: true } : ctx.execution ? { executionId: ctx.execution.id } : {}),
      ...(guard ? { guard } : {}),
    })
    if (!detach) {
      await ctx.bus.publish(event)
      return event
    }
    ctx.bus.publish(event).catch((err: unknown) => {
      log.warn(
        `${this.id ?? 'emit'}: lo que disparó "${type}" falló: ${err instanceof Error ? err.message : String(err)}`,
        { 'ia.event.id': event.id },
      )
    })
    return event
  }
}
