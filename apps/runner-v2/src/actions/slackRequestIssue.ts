/**
 * El issue que sale de un pedido de Slack (`slack.request`) queda vinculado a su hilo desde que
 * nace: `create_github_issue` escribe el bloque `## Slack` con el link del pedido —el mismo que
 * lee `request_slack_review`, así que el review del PRD y el del PR contestan en ESE hilo— y el
 * runner contesta en el hilo con el issue, sin modelo. Con cualquier otro evento no hace nada.
 */
import type { PipelineExecutionContext } from '@ia-flow/agent-engine'
import type { CreateGithubIssueHooks } from '@ia-flow/github-tools'
import type { SlackClient } from '@ia-flow/slack-api'
import { SLACK_REQUEST } from '../intake/slackRequest.js'
import { SLACK_SECTION } from './RequestSlackReviewAction.js'

type SlackPort = Pick<SlackClient, 'enabled' | 'permalink' | 'postMessage'>

/** El mensaje del pedido que corre la acción, si la corre un `slack.request`. */
export function requestMessageOf(
  ctx: Pick<PipelineExecutionContext, 'event'>,
): { channel: string; ts: string } | undefined {
  if (ctx.event.type !== SLACK_REQUEST) return undefined
  const payload = (ctx.event.payload ?? {}) as Record<string, unknown>
  const { channel, ts } = payload
  return typeof channel === 'string' && typeof ts === 'string' ? { channel, ts } : undefined
}

export function slackRequestIssueHooks(slack: SlackPort): CreateGithubIssueHooks {
  const request = (ctx: PipelineExecutionContext) =>
    slack.enabled ? requestMessageOf(ctx) : undefined
  return {
    sections: async (ctx) => {
      const message = request(ctx)
      if (!message) return []
      const link = await slack.permalink(message.channel, message.ts)
      return [{ id: SLACK_SECTION, markdown: `## Slack\n\n${link}` }]
    },
    onCreated: async (issue, ctx) => {
      const message = request(ctx)
      if (!message) return
      await slack
        .postMessage({
          channel: message.channel,
          threadTs: message.ts,
          // `owner/repo#N` es lo que busca `locateSlack` para ubicar las respuestas del hilo.
          text: `Issue: ${issue.owner}/${issue.repo}#${issue.number}\n${issue.url}`,
        })
        .catch((error: unknown) => {
          throw new Error(`no se pudo contestar en el hilo del pedido: ${(error as Error).message}`)
        })
    },
  }
}
