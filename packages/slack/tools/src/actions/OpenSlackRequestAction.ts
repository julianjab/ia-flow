import { Action, deriveEvent, type PipelineExecutionContext } from '@ia-flow/agent-engine'
import type { SlackClient } from '@ia-flow/slack-api'
import { z } from 'zod'

/** Un pedido nuevo desde Slack: lo despacha el ingreso (una persona) o esta acción (un agente). */
export const SLACK_REQUEST = 'slack.request'

const Input = z.strictObject({
  channel: z.string().min(1).describe('El id del canal de pedidos (ej. C0ABC123).'),
  text: z
    .string()
    .min(1)
    .describe('El pedido, como lo escribiría una persona: qué pasa, dónde y qué se espera.'),
})

/** El tope de pedidos por día, canal y agente. `take` es atómico: cuenta y reserva a la vez. */
export interface SlackRequestQuota {
  /** Reserva un pedido del día; `false` si `agent` ya abrió `limit` en `channel` ese día. */
  take(key: { day: string; channel: string; agent: string }, limit: number): boolean
}

export interface OpenSlackRequestOptions {
  slack: Pick<SlackClient, 'enabled' | 'postMessage' | 'permalink'>
  /** `slack.requests` de la config: los canales de pedidos y el tope por agente. Sin esto, la
   *  acción no abre nada. */
  requests: { channels: readonly string[]; agentsPerDay: number } | undefined
  quota: SlackRequestQuota
  now?: () => Date
}

/**
 * `open_slack_request`: un agente abre un pedido en un canal de pedidos, como lo haría una persona.
 * Lo publica con su marca y despacha el `slack.request` (con `openedBy: { agent }`) que atiende la
 * misma pipeline que el de una persona — el ingreso no lo ve: descarta los mensajes de bots.
 *
 * Contra los bucles: un agente que corre por un pedido de otro agente no abre otro (`openedBy` en
 * el evento), y cada agente tiene un tope por día y canal (`agents.perDay`, 0 por default).
 */
export class OpenSlackRequestAction extends Action<typeof Input, string> {
  readonly description =
    'Abre un pedido nuevo en un canal de pedidos de Slack, como lo haría una persona: lo atiende la pipeline de pedidos (crea el issue y contesta en el hilo). Tiene un tope por día; no funciona si lo que estás atendiendo ya es un pedido de un agente.'
  readonly input = Input

  constructor(private readonly options: OpenSlackRequestOptions) {
    super({ id: 'open_slack_request' })
  }

  async execute(input: z.infer<typeof Input>, ctx: PipelineExecutionContext): Promise<string> {
    const { slack, requests, quota } = this.options
    const agent = this.check(input, ctx)
    if (!slack.enabled) throw new Error('Slack no está configurado (SLACK_BOT_TOKEN)')
    const limit = requests?.agentsPerDay ?? 0
    const day = (this.options.now?.() ?? new Date()).toISOString().slice(0, 10)
    if (!quota.take({ day, channel: input.channel, agent }, limit)) {
      throw new Error(
        `${agent} ya abrió ${limit} pedido(s) hoy en ${input.channel}: es el tope de slack.requests.agents.perDay`,
      )
    }
    const posted = await slack.postMessage({
      channel: input.channel,
      text: `${input.text}\n\n_Pedido abierto por el agente \`${agent}\`._`,
    })
    const event = deriveEvent(
      ctx.event,
      SLACK_REQUEST,
      {
        text: input.text,
        channel: posted.channel,
        author: agent,
        ts: posted.ts,
        threadTs: posted.ts,
        eventId: `${SLACK_REQUEST}:${posted.channel}:${posted.ts}`,
        mentionsBot: false,
        openedBy: { agent },
      },
      {
        scope: {
          source: 'slack',
          channel: posted.channel,
          thread: `${posted.channel}:${posted.ts}`,
        },
        // Nace adentro de esta ejecución: el engine no la hace esperar por ella misma.
        ...(ctx.execution ? { executionId: ctx.execution.id } : {}),
      },
    )
    await ctx.bus.publish(event)
    return `Pedido abierto: ${await slack.permalink(posted.channel, posted.ts)}`
  }

  /** Lo que no depende de Slack: quién lo pide, que no sea un bucle, el canal y el tope. */
  private check(input: z.infer<typeof Input>, ctx: PipelineExecutionContext): string {
    const { requests } = this.options
    const agent = ctx.agentId
    if (!agent) throw new Error('open_slack_request la usa un agente, como tool')
    const payload = (ctx.event.payload ?? {}) as { openedBy?: unknown }
    if (payload.openedBy) {
      throw new Error(
        'lo que estás atendiendo es un pedido de un agente: un agente no abre otro pedido desde ahí',
      )
    }
    if (!requests) throw new Error('No hay canales de pedidos: falta slack.requests en la config')
    if (!requests.channels.includes(input.channel)) {
      throw new Error(
        `${input.channel} no es un canal de pedidos (slack.requests.channels: ${requests.channels.join(', ')})`,
      )
    }
    if (requests.agentsPerDay === 0) {
      throw new Error('Los agentes no abren pedidos: falta slack.requests.agents.perDay')
    }
    return agent
  }
}
