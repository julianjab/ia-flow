import { Action, type PipelineExecutionContext } from '@ia-flow/agent-engine'
import type { SlackClient } from '@ia-flow/slack-api'
import { z } from 'zod'
import { parseBlocks } from './SlackPostMessageAction.js'

const Input = z.strictObject({
  channel: z
    .string()
    .regex(/^[CDG][A-Z0-9]+$/, 'un id de canal de Slack (C…, D… o G…)')
    .describe('El id del canal del mensaje (ej. C0ABC123).'),
  ts: z
    .string()
    .regex(/^\d+\.\d{6}$/, 'un ts de Slack (1700000000.123456)')
    .describe('El `ts` del mensaje del bot a reemplazar.'),
  text: z.string().min(1).describe('El texto nuevo (mrkdwn), p.ej. «Confirmado por <@U123>».'),
  blocks: z
    .union([z.array(z.record(z.string(), z.unknown())), z.string()])
    .optional()
    .describe(
      'Opcional: los bloques nuevos. Sin esto, el mensaje queda sólo con `text` (sin botones).',
    ),
})

/** El mensaje que tiene el botón del clic que despertó la pipeline. */
export interface SlackClickedMessage {
  channel: string
  ts: string
}

export interface SlackUpdateMessageOptions {
  /** Sólo reemplaza el mensaje del clic (`slack.action`): sin clic, no edita nada. */
  origin?: (ctx: PipelineExecutionContext) => SlackClickedMessage | undefined
  /** Los mensajes que esta action no toca (p.ej. los de las propuestas del runner): `true` = no. */
  protectedMessage?: (channel: string, ts: string) => boolean
}

/** `slack_update_message`: reemplaza un mensaje del bot (`chat.update`), p.ej. para sacarle los
 *  botones después de un clic y dejar quién eligió qué. Escribe: un agente sólo la recibe con
 *  `allowWrite()`; con `origin`, sólo el mensaje del clic. */
export class SlackUpdateMessageAction extends Action<typeof Input, string> {
  readonly description =
    'Reemplaza un mensaje que publicó el bot en Slack (texto y bloques): sin bloques, le saca los botones.'
  readonly input = Input

  constructor(
    private readonly client: SlackClient,
    private readonly options: SlackUpdateMessageOptions = {},
  ) {
    super({ id: 'slack_update_message' })
  }

  async execute(input: z.infer<typeof Input>, ctx: PipelineExecutionContext): Promise<string> {
    if (this.options.origin) {
      const clicked = this.options.origin(ctx)
      if (!clicked || clicked.channel !== input.channel || clicked.ts !== input.ts) {
        throw new Error(
          'slack_update_message: sólo podés editar el mensaje del botón que se tocó en este evento',
        )
      }
    }
    if (this.options.protectedMessage?.(input.channel, input.ts)) {
      throw new Error(
        'slack_update_message: ese mensaje es del runner (una propuesta): no se edita',
      )
    }
    const blocks = parseBlocks(input.blocks)
    await this.client.updateMessage({
      channel: input.channel,
      ts: input.ts,
      text: input.text,
      ...(blocks ? { blocks } : {}),
    })
    return `Mensaje ${input.ts} de ${input.channel} actualizado.`
  }
}
