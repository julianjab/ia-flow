import { Action, type PipelineExecutionContext } from '@ia-flow/agent-engine'
import { type SlackClient, threadTsOf } from '@ia-flow/slack-api'
import { z } from 'zod'
import { type SlackWorkingMarks, WORKING_REACTION } from './SlackSetStatusAction.js'

const Input = z.strictObject({
  channel: z.string().min(1).describe('El id del canal (ej. C0ABC123).'),
  text: z.string().min(1).describe('El mensaje (mrkdwn de Slack; `<@U123>` menciona).'),
  thread: z
    .string()
    .optional()
    .describe('El link de un mensaje del hilo donde responder. Sin esto, un mensaje nuevo.'),
  blocks: z
    .union([z.array(z.record(z.string(), z.unknown())), z.string()])
    .optional()
    .describe(
      'Opcional: bloques de Block Kit (o su JSON), p.ej. un `actions` con botones (`button`, hasta 25) o un menú (`static_select`). `text` queda como resumen de la notificación. Los `action_id` que empiezan con `ia-flow.` son del runner y no se aceptan.',
    ),
})

/** El prefijo de los `action_id` que publica el runner (las propuestas): un agente no los usa, así
 *  un botón suyo nunca se confunde con uno firmado por el runner. */
export const RESERVED_ACTION_PREFIX = 'ia-flow.'

/** Los bloques del input: el JSON de una plantilla (`{{steps.x.blocks}}`) o la lista. */
export function parseBlocks(input: unknown): Record<string, unknown>[] | undefined {
  if (input === undefined || input === '') return undefined
  const value = typeof input === 'string' ? JSON.parse(input) : input
  if (!Array.isArray(value) || !value.every((b) => typeof b === 'object' && b !== null)) {
    throw new Error('slack_post_message: `blocks` tiene que ser una lista de bloques de Block Kit')
  }
  if (value.length > 50) throw new Error('slack_post_message: Slack acepta hasta 50 bloques')
  if (reservedActionIds(value).length > 0) {
    throw new Error(
      `slack_post_message: los action_id que empiezan con \`${RESERVED_ACTION_PREFIX}\` son del runner`,
    )
  }
  return value as Record<string, unknown>[]
}

/** Los `action_id` con el prefijo del runner, en cualquier nivel de los bloques. */
function reservedActionIds(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(reservedActionIds)
  if (typeof value !== 'object' || value === null) return []
  const found = Object.entries(value).flatMap(([key, inner]) =>
    key === 'action_id' && typeof inner === 'string' && inner.startsWith(RESERVED_ACTION_PREFIX)
      ? [inner]
      : reservedActionIds(inner),
  )
  return found
}

/** De dónde vino el pedido en Slack: el canal (o DM) y el hilo donde se contesta. */
export interface SlackOrigin {
  channel: string
  /** El `ts` del hilo (o del mensaje, si no estaba en uno): contestar ahí abre o sigue ese hilo. */
  threadTs?: string
  /** Es un mensaje directo: también se puede contestar suelto en el DM, fuera del hilo. */
  isDm?: boolean
}

export interface SlackPostMessageOptions {
  /** Sólo contesta donde vino el pedido: el hilo o el DM de `origin(ctx)`. Sin origen (el pedido
   *  no vino de Slack), no publica nada. */
  origin?: (ctx: PipelineExecutionContext) => SlackOrigin | undefined
  /** Las 👀 que puso `slack_set_status`: al publicar en un hilo que tiene una, la saca. */
  marks?: SlackWorkingMarks
}

/** `slack_post_message`: publica en un canal o en un hilo. Escribe: un agente sólo la recibe con
 *  `allowWrite()`; el canal se puede fijar desde la definición (`with: { channel }`), y con
 *  `origin`, el tope lo pone el evento: sólo el hilo o el DM de donde vino el pedido. */
export class SlackPostMessageAction extends Action<typeof Input, string> {
  readonly description =
    'Publica un mensaje en un canal de Slack, o dentro de un hilo si pasás el link de uno de sus mensajes. Devuelve el link del mensaje.'
  readonly input = Input

  constructor(
    private readonly client: SlackClient,
    private readonly options: SlackPostMessageOptions = {},
  ) {
    super({ id: 'slack_post_message' })
  }

  async execute(input: z.infer<typeof Input>, ctx: PipelineExecutionContext): Promise<string> {
    const threadTs = input.thread ? threadTsOf(input.thread) : undefined
    if (this.options.origin) confine(this.options.origin(ctx), input.channel, threadTs)
    const blocks = parseBlocks(input.blocks)
    const posted = await this.client.postMessage({
      channel: input.channel,
      text: input.text,
      ...(threadTs ? { threadTs } : {}),
      ...(blocks ? { blocks } : {}),
    })
    if (threadTs) await this.clearMark(input.channel, threadTs)
    return this.client.permalink(posted.channel, posted.ts)
  }

  /** La 👀 de «estoy trabajando» del hilo, si `slack_set_status` puso una: ya se contestó. Que no
   *  se pueda sacar no hace fallar lo que ya se publicó. */
  private async clearMark(channel: string, threadTs: string): Promise<void> {
    const messageTs = this.options.marks?.take(channel, threadTs)
    if (!messageTs) return
    await this.client
      .removeReaction({ channel, ts: messageTs, name: WORKING_REACTION })
      .catch(() => undefined)
  }
}

/** Tira si `channel`/`threadTs` no es el hilo o el DM de `origin`: el mensaje que lo explica es lo
 *  que lee el agente. */
function confine(origin: SlackOrigin | undefined, channel: string, threadTs: string | undefined) {
  if (!origin) {
    throw new Error(
      'slack_post_message: este pedido no vino de Slack, así que no podés publicar ahí. Contestá en tu respuesta.',
    )
  }
  const where = origin.isDm ? 'el DM' : 'el hilo'
  if (channel !== origin.channel) {
    throw new Error(
      `slack_post_message: sólo podés contestar en ${where} de donde vino el pedido (canal ${origin.channel}), no en ${channel}.`,
    )
  }
  if (threadTs === undefined ? !origin.isDm : threadTs !== origin.threadTs) {
    throw new Error(
      `slack_post_message: sólo podés contestar en el hilo de donde vino el pedido: pasá en \`thread\` el link de uno de sus mensajes (ts ${origin.threadTs}).`,
    )
  }
}
