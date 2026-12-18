/**
 * Slack: leer un hilo o un canal, publicar y armar la pestaña Home de una persona
 * (`@ia-flow/slack-tools`), y pedir review del PR de la
 * task (`request_slack_review`). Todas usan el bot token de `SLACK_BOT_TOKEN`; sin él, fallan al
 * llamarlas diciendo por qué.
 */

import type { DomainEvent } from '@ia-flow/agent-engine'
import {
  SlackChannelHistoryAction,
  type SlackOrigin,
  SlackPostMessageAction,
  SlackPublishHomeAction,
  SlackReadThreadAction,
  SlackSetStatusAction,
  SlackUpdateMessageAction,
  SlackWorkingMarks,
} from '@ia-flow/slack-tools'
import { defineAction, SlackReviewSchema } from '../defineAction.js'
import { RequestSlackReviewAction } from '../RequestSlackReviewAction.js'
import { SlackConfirmProposalAction } from '../SlackConfirmProposalAction.js'
import { projectOf } from './project.js'

/** Las 👀 de «estoy trabajando» que puso `slack_set_status`, para que `slack_post_message` las saque
 *  al contestar en el hilo. Una por proceso: un reinicio con una puesta la deja huérfana. */
const workingMarks = new SlackWorkingMarks()

export default [
  defineAction({
    id: 'slack_read_thread',
    create: (ctx) => new SlackReadThreadAction(ctx.services.slack),
  }),
  defineAction({
    id: 'slack_channel_history',
    create: (ctx) => new SlackChannelHistoryAction(ctx.services.slack),
  }),
  // `onlyOrigin: true`: sólo contesta en el hilo o el DM de donde vino el pedido (el evento), nunca
  // en otro canal. El asistente la recibe así (`capabilities/assistant.yaml`).
  defineAction({
    id: 'slack_post_message',
    create: (ctx) =>
      new SlackPostMessageAction(ctx.services.slack, {
        marks: workingMarks,
        ...(ctx.options.onlyOrigin === true ? { origin: (run) => slackOriginOf(run.event) } : {}),
      }),
  }),
  // Reemplaza un mensaje del bot (`chat.update`): sacarle los botones después de un clic. Con
  // `onlyOrigin: true`, sólo el mensaje del botón que despertó la pipeline (`slack.action`).
  defineAction({
    id: 'slack_update_message',
    create: (ctx) =>
      new SlackUpdateMessageAction(ctx.services.slack, {
        // El mensaje de una propuesta lo edita sólo el runner, al decidirla.
        protectedMessage: (channel, ts) => ctx.services.slackProposals.holdsMessage(channel, ts),
        ...(ctx.options.onlyOrigin === true
          ? { origin: (run) => clickedMessageOf(run.event) }
          : {}),
      }),
  }),
  // El paso que decide las propuestas del asistente publicadas con botones (`on: [slack.action]`).
  defineAction({
    id: 'slack_confirm_proposal',
    create: (ctx) =>
      new SlackConfirmProposalAction(ctx.services.slackProposals, ctx.services.slackClickSecrets),
  }),
  // «Está pensando…» en el hilo (`assistant.threads.setStatus`), o 👀 si Slack no lo acepta; sale
  // al contestar con `slack_post_message`, o con `status: ''`.
  defineAction({
    id: 'slack_set_status',
    create: (ctx) => new SlackSetStatusAction(ctx.services.slack, workingMarks),
  }),
  // La pestaña Home de una persona (`views.publish`): el `slack.home_opened` trae a quién; qué
  // mostrar lo arma la config (`with: { user: '{{user}}', blocks: '{{steps.<render>.blocks}}' }`).
  defineAction({
    id: 'slack_publish_home',
    create: (ctx) => new SlackPublishHomeAction(ctx.services.slack),
  }),
  defineAction({
    id: 'request_slack_review',
    create: (ctx) => {
      const project = projectOf(ctx, 'request_slack_review')
      return new RequestSlackReviewAction({
        github: ctx.services.github,
        slack: ctx.services.slack,
        users: ctx.services.slackUsers,
        project: project.slackReview,
        // Un repo del catálogo puede traer `slackReviewChannel`/`slackReviewers`/`slackReviewMessage`.
        repo: (owner, repo) => {
          const entry = project.repos.find(
            (candidate) => candidate.githubOwner === owner && candidate.githubRepo === repo,
          )
          return entry ? SlackReviewSchema.parse(entry) : undefined
        },
      })
    },
  }),
]

const str = (value: unknown): string | undefined =>
  typeof value === 'string' && value !== '' ? value : undefined

/**
 * De dónde vino un evento en Slack: un `slack.*` crudo (un DM, una mención) o un comentario que
 * llegó por un hilo (`slack.channel` del `issue_comment`). `undefined` si no vino de Slack.
 */
export function slackOriginOf(event: DomainEvent): SlackOrigin | undefined {
  const payload = (event.payload ?? {}) as Record<string, unknown>
  if (event.type.startsWith('slack.')) {
    const channel = str(payload.channel)
    // Un clic (`slack.action`) no trae `ts`: se contesta en el hilo de su mensaje.
    const threadTs = str(payload.threadTs) ?? str(payload.ts) ?? str(payload.messageTs)
    return channel
      ? { channel, ...(threadTs ? { threadTs } : {}), isDm: payload.isDm === true }
      : undefined
  }
  const slack = payload.slack as Record<string, unknown> | undefined
  const channel = str(slack?.channel)
  if (!channel) return undefined
  const threadTs = str(slack?.threadTs) ?? str(slack?.ts)
  return { channel, ...(threadTs ? { threadTs } : {}) }
}

/** El mensaje del botón de un `slack.action`; `undefined` si el evento no es un clic. */
export function clickedMessageOf(event: DomainEvent): { channel: string; ts: string } | undefined {
  if (event.type !== 'slack.action') return undefined
  const payload = (event.payload ?? {}) as Record<string, unknown>
  const channel = str(payload.channel)
  const ts = str(payload.messageTs)
  return channel && ts ? { channel, ts } : undefined
}
