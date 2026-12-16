/**
 * El acuse de un comentario humano (`EngineOptions.feedback`): que la persona vea qué pasó con lo
 * que escribió mientras corre un agente en su task. Lo recibió el agente que corre (`injected`):
 * 👀. Quedó esperando turno (`queued`): ⏳, que pasa a 👀 cuando la corrida arranca (`started`).
 *
 * GitHub no tiene ⏳ entre sus reacciones (sólo 👍 👎 😄 🎉 😕 ❤️ 🚀 👀): ahí el acuse de "en cola"
 * está apagado, salvo que se active `ACKS.githubQueuedLine` (una línea en el issue o el PR). En
 * Slack todo va como reacción sobre el mensaje.
 *
 * Todo lo dispara el engine al inyectar o encolar: nada de polling, y sin comentarios humanos no
 * hace ninguna llamada. Un error se loguea y no toca la corrida.
 */
import type { EventFeedback } from '@ia-flow/agent-engine'
import type { GithubClient } from '@ia-flow/github-api'
import { replyToComment } from './dropNotice.js'
import { type CommentEvent, humanComment } from './humanComment.js'

/** Qué se ve en cada caso. Los nombres de Slack van sin `:`; los de GitHub, como su API. */
export const ACKS = {
  injected: { github: 'eyes', slack: 'eyes' },
  queued: { slack: 'hourglass_flowing_sand' },
  /** En GitHub, al encolar: una línea en el issue o el PR. `undefined` = apagado. Para activarla,
   *  ej. `'⏳ [Tu comentario]({link}) queda en cola: corre cuando termine el agente actual.'`. */
  githubQueuedLine: undefined as string | undefined,
}

/** La marca de la línea de "en cola": un comentario del engine, no un pedido. */
export const QUEUED_MARK = '<!-- ia-flow:queued -->'

export interface CommentAckPorts {
  github(owner: string, repo: string): Pick<GithubClient, 'requestJson'>
  slack?: {
    enabled: boolean
    addReaction(input: { channel: string; ts: string; name: string }): Promise<void>
    removeReaction(input: { channel: string; ts: string; name: string }): Promise<void>
  }
  log(line: string): void
}

type Acks = Required<Pick<EventFeedback, 'injected' | 'queued' | 'started'>>

/** Los callbacks del engine para el acuse. */
export function commentAcks(ports: CommentAckPorts): Acks {
  const run = (what: string, comment: CommentEvent, work: () => Promise<void>) => {
    work().catch((err: unknown) => {
      ports.log(
        `no pude dar el acuse (${what}) al comentario de ${comment.author} en ${comment.owner}/${comment.repo}: ${err instanceof Error ? err.message : String(err)}`,
      )
    })
  }
  /** El mensaje de Slack, si se le puede reaccionar. */
  const slackMessage = (comment: CommentEvent) => {
    const ts = comment.slack?.ts
    return comment.slack && ts && ports.slack?.enabled
      ? { slack: ports.slack, channel: comment.slack.channel, ts }
      : undefined
  }
  return {
    injected: ({ event }) => {
      const comment = humanComment(event)
      if (!comment) return
      run('injected', comment, async () => {
        if (comment.slack) {
          const message = slackMessage(comment)
          if (message) await message.slack.addReaction({ ...message, name: ACKS.injected.slack })
          return
        }
        await ports
          .github(comment.owner, comment.repo)
          .requestJson(
            `/repos/${comment.owner}/${comment.repo}/issues/comments/${comment.commentId}/reactions`,
            { method: 'POST', body: JSON.stringify({ content: ACKS.injected.github }) },
          )
      })
    },
    queued: ({ event }) => {
      const comment = humanComment(event)
      if (!comment) return
      run('queued', comment, async () => {
        if (comment.slack) {
          const message = slackMessage(comment)
          if (message) await message.slack.addReaction({ ...message, name: ACKS.queued.slack })
          return
        }
        const line = ACKS.githubQueuedLine
        if (!line) return
        await replyToComment(
          ports.github(comment.owner, comment.repo),
          comment,
          (link) => `${QUEUED_MARK}\n${line.replace('{link}', link)}`,
        )
      })
    },
    started: ({ event }) => {
      const comment = humanComment(event)
      const message = comment && slackMessage(comment)
      if (!comment || !message) return
      run('started', comment, async () => {
        await message.slack.removeReaction({ ...message, name: ACKS.queued.slack })
        await message.slack.addReaction({ ...message, name: ACKS.injected.slack })
      })
    },
  }
}
