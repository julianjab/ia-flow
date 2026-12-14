/**
 * Un pedido NUEVO desde Slack (`slack.request`): un mensaje raíz —no la respuesta de un hilo— en un
 * canal de `slack.requests.channels`. A diferencia de `slack.message`, no tiene task todavía: lo
 * atiende una pipeline del proyecto (`on: [slack.request]`), que crea el issue y contesta en el
 * hilo del pedido. `resolve_task` no lo ubica.
 *
 * Un pedido fuera de la lista se ignora: si le escribieron al bot, queda en debug (la mención dice
 * que alguien lo esperaba); un mensaje cualquiera de otro canal, ni eso.
 */
import { createEvent, type DomainEvent } from '@ia-flow/agent-engine'
import type { SlackSocketEvent } from '@ia-flow/slack-socket'

export const SLACK_REQUEST = 'slack.request'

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
  return text.replaceAll(`<@${botUserId}>`, ' ').replace(/\s+/g, ' ').trim()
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
