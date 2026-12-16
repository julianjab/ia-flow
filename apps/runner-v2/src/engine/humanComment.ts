/**
 * El comentario de una persona que trae un evento del engine: un `issue_comment` de GitHub o un
 * mensaje de un hilo de Slack que el intake volvió `issue_comment` (`source: slack`). Es lo que
 * leen el aviso de lo descartado (`dropNotice`) y el acuse (`commentAcks`) para saber a quién
 * contestarle y dónde. Un bot o un comentario del engine no cuentan (`isHumanComment`).
 */
import type { DomainEvent } from '@ia-flow/agent-engine'
import { isHumanComment } from '../intake/heldComments.js'

/** Un owner o un repo que se puede poner en una ruta de la API. */
const SAFE_SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/

export interface CommentEvent {
  owner: string
  repo: string
  body: string
  author: string
  commentId: number
  /** Si vino de Slack: el hilo y, si se sabe, el mensaje (`ts`, para reaccionarle). */
  slack?: { channel: string; threadTs: string; ts?: string }
}

/** El comentario de una persona que trae `event`, o `undefined` si no es uno. */
export function humanComment(event: DomainEvent<any>): CommentEvent | undefined {
  if (event.type !== 'issue_comment') return undefined
  const payload = (event.payload ?? {}) as Record<string, unknown>
  const { owner, repo, body, author, commentId } = payload
  if (typeof owner !== 'string' || !SAFE_SEGMENT.test(owner)) return undefined
  if (typeof repo !== 'string' || !SAFE_SEGMENT.test(repo)) return undefined
  if (typeof body !== 'string' || typeof author !== 'string') return undefined
  if (!isHumanComment(body, author)) return undefined
  if (payload.source === 'slack') {
    const slack = slackThread(payload.slack)
    return slack ? { owner, repo, body, author, commentId: Number(commentId), slack } : undefined
  }
  if (typeof commentId !== 'number') return undefined
  return { owner, repo, body, author, commentId }
}

/** El hilo (y el mensaje) de un comentario que vino de Slack, si está completo. */
function slackThread(raw: unknown): CommentEvent['slack'] {
  const slack = raw as { channel?: unknown; threadTs?: unknown; ts?: unknown } | undefined
  if (typeof slack?.channel !== 'string' || typeof slack.threadTs !== 'string') return undefined
  return {
    channel: slack.channel,
    threadTs: slack.threadTs,
    ...(typeof slack.ts === 'string' ? { ts: slack.ts } : {}),
  }
}
