import { Action } from '@ia-flow/agent-engine'
import type { SlackClient } from '@ia-flow/slack-api'
import { z } from 'zod'

/** La reacción con la que se avisa que se está trabajando si Slack no acepta el estado. */
export const WORKING_REACTION = 'eyes'

const Input = z.strictObject({
  channel: z.string().min(1).describe('El id del canal o del DM (ej. C0ABC123).'),
  thread_ts: z
    .string()
    .optional()
    .describe(
      'El `ts` del hilo. Sin él (un DM o una mención suelta: el mensaje es la raíz), `message_ts`.',
    ),
  message_ts: z
    .string()
    .optional()
    .describe(
      'El `ts` del mensaje que se atiende: el hilo si falta `thread_ts`, y donde va la 👀.',
    ),
  status: z
    .string()
    .describe('Lo que se muestra mientras trabaja (ej. «está pensando…»). Vacío lo saca.'),
  loading_messages: z
    .array(z.string().min(1))
    .max(10)
    .optional()
    .describe('Mensajes que Slack rota mientras dura el estado.'),
})

/**
 * Las 👀 puestas como respaldo, por hilo, hasta que se contesta o se limpia: las comparten
 * `slack_set_status` (que la pone) y `slack_post_message` (que la saca al publicar en el hilo). En
 * memoria: un reinicio con una 👀 puesta la deja huérfana, y eso no rompe nada.
 */
export class SlackWorkingMarks {
  private readonly marks = new Map<string, string>()

  mark(channel: string, threadTs: string, messageTs: string): void {
    this.marks.set(`${channel}:${threadTs}`, messageTs)
  }

  /** La 👀 del hilo, si hay, y la olvida. */
  take(channel: string, threadTs: string): string | undefined {
    const key = `${channel}:${threadTs}`
    const messageTs = this.marks.get(key)
    this.marks.delete(key)
    return messageTs
  }
}

/**
 * `slack_set_status`: muestra que la app está trabajando en un hilo (`assistant.threads.setStatus`:
 * el «… is working» nativo de un agente, en un DM, en el panel de asistente o en un hilo de canal).
 * Slack lo saca solo cuando la app publica en el hilo; `status: ''` lo saca a mano (para cuando se
 * termina sin contestar). Si Slack no acepta el estado, pone una 👀 en el mensaje
 * (`reactions:write`), que sale cuando `slack_post_message` publica en el hilo o con `status: ''`.
 * Escribe: un agente sólo la recibe con `allowWrite()`.
 */
export class SlackSetStatusAction extends Action<typeof Input, string> {
  readonly description =
    'Muestra en un hilo de Slack que estás trabajando (o lo saca con status vacío). Slack lo saca solo cuando contestás en el hilo.'
  readonly input = Input

  constructor(
    private readonly client: SlackClient,
    private readonly marks: SlackWorkingMarks,
  ) {
    super({ id: 'slack_set_status' })
  }

  async execute(input: z.infer<typeof Input>): Promise<string> {
    // Un DM o una mención suelta no traen `threadTs`: el mensaje es la raíz del hilo.
    const threadTs = input.thread_ts || input.message_ts
    if (!threadTs) throw new Error('slack_set_status: falta thread_ts o message_ts')
    const where = { channel: input.channel, threadTs }
    if (input.status === '') return this.clear(where)
    try {
      await this.client.setThreadStatus({
        ...where,
        status: input.status,
        ...(input.loading_messages ? { loadingMessages: input.loading_messages } : {}),
      })
      return `estado «${input.status}» en el hilo ${threadTs}`
    } catch (error) {
      const messageTs = input.message_ts || threadTs
      await this.client.addReaction({
        channel: input.channel,
        ts: messageTs,
        name: WORKING_REACTION,
      })
      this.marks.mark(input.channel, threadTs, messageTs)
      return `Slack no aceptó el estado (${(error as Error).message}): puse 👀 en ${messageTs}`
    }
  }

  private async clear(where: { channel: string; threadTs: string }): Promise<string> {
    const messageTs = this.marks.take(where.channel, where.threadTs)
    if (messageTs) {
      await this.client.removeReaction({
        channel: where.channel,
        ts: messageTs,
        name: WORKING_REACTION,
      })
      return `saqué la 👀 de ${messageTs}`
    }
    // Sin 👀: era el estado nativo. Si Slack ya lo sacó (se contestó), no hay nada que hacer.
    await this.client.setThreadStatus({ ...where, status: '' }).catch(() => undefined)
    return `saqué el estado del hilo ${where.threadTs}`
  }
}
