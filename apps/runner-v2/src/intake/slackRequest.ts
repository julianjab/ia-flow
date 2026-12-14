/**
 * Un pedido NUEVO desde Slack (`slack.request`): un mensaje raíz —no la respuesta de un hilo— en un
 * canal de `slack.requests.channels`. A diferencia de `slack.message`, no tiene task todavía: lo
 * atiende una pipeline del proyecto (`on: [slack.request]`), que crea el issue y contesta en el
 * hilo del pedido. `resolve_task` no lo ubica.
 *
 * Dentro de un canal de la lista, todo mensaje raíz es un pedido, mencione o no al bot: el ingreso
 * sólo filtra por canal y `mentionsBot` va como dato, para que la pipeline del deploy decida con
 * su `when` (p. ej. `{ field: mentionsBot, op: eq, value: true }`) si sólo atiende menciones.
 *
 * Un pedido fuera de la lista se ignora: si le escribieron al bot, queda en debug (la mención dice
 * que alguien lo esperaba); un mensaje cualquiera de otro canal, ni eso.
 */
import { createEvent, type DomainEvent } from '@ia-flow/agent-engine'
import type { SlackSocketEvent } from '@ia-flow/slack-socket'
// El tipo lo comparte con `open_slack_request`, que despacha el pedido de un agente.
import { SLACK_REQUEST } from '@ia-flow/slack-tools'

export { SLACK_REQUEST }

/** `slack.requests` de runner.yaml: sólo lo que mira el ingreso. */
export interface SlackRequestChannels {
  channels: readonly string[]
}

export type RequestVerdict = { request: true } | { request: false; ignored?: string }

export function classifyRequest(
  event: SlackSocketEvent,
  requests: SlackRequestChannels | undefined,
  botUserId: string | undefined,
): RequestVerdict {
  if (!requests || event.isThreadReply) return { request: false }
  if (requests.channels.includes(event.channel)) return { request: true }
  const mentioned = botUserId !== undefined && event.mentions.includes(botUserId)
  return mentioned
    ? { request: false, ignored: `el canal ${event.channel} no está en slack.requests.channels` }
    : { request: false }
}

/** El texto del pedido sin la mención al bot: lo que pidió la persona. */
export function requestText(text: string, botUserId: string | undefined): string {
  if (!botUserId) return text.trim()
  const mention = `<@${botUserId}>`
  // Sólo se tocan las líneas con la mención: el resto (listas, párrafos, código indentado) va al
  // body del issue tal cual.
  return text
    .split('\n')
    .map((line) =>
      line.includes(mention)
        ? line
            .split(mention)
            .map((part) => part.trim())
            .filter((part) => part !== '')
            .join(' ')
        : line,
    )
    .join('\n')
    .trim()
}

/** El `slack.request` de un mensaje raíz. El hilo del pedido es el del propio mensaje (`ts`). */
export function slackRequestEvent(
  event: SlackSocketEvent,
  botUserId: string | undefined,
): DomainEvent<Record<string, unknown>> {
  return createEvent(
    SLACK_REQUEST,
    {
      text: requestText(event.text, botUserId),
      channel: event.channel,
      author: event.user,
      ts: event.ts,
      threadTs: event.ts,
      eventId: event.eventId,
      mentionsBot: botUserId !== undefined && event.mentions.includes(botUserId),
    },
    { scope: { source: 'slack', channel: event.channel, thread: `${event.channel}:${event.ts}` } },
  )
}
