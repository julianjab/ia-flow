/**
 * El aviso a una persona cuyo comentario ninguna pipeline va a atender (`EngineOptions.feedback`,
 * `dropped`): la regla lo descartó con la task ocupada (`ifRunning: skip`), o esperó su turno y al
 * tomarlo ya no aplicaba (`superseded`). Sin esto, el comentario quedaba sin respuesta y sin rastro.
 *
 * Una línea donde escribió: en el hilo si vino de Slack, y si no, en el issue o el PR del
 * comentario. Sólo un `issue_comment` de una persona: un evento del sistema o de un bot no avisa.
 * Se llama sólo cuando el engine descarta algo: no cuesta nada mientras no pasa.
 */
import type { DroppedEvent, EventFeedback } from '@ia-flow/agent-engine'
import type { GithubClient } from '@ia-flow/github-api'
import { isHumanComment } from '../intake/heldComments.js'

/** La marca del aviso: un comentario del engine, no un pedido (`isHumanComment`). */
export const DROP_MARK = '<!-- ia-flow:dropped -->'

/** Un owner o un repo que se puede poner en una ruta de la API. */
const SAFE_SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/

/** Dónde avisa: GitHub por repo (el cliente de su instalación) y Slack, si hay token. */
export interface DropNoticePorts {
  github(owner: string, repo: string): Pick<GithubClient, 'requestJson'>
  slack?: {
    enabled: boolean
    postMessage(input: { channel: string; text: string; threadTs?: string }): Promise<unknown>
  }
  log(line: string): void
}

interface CommentEvent {
  owner: string
  repo: string
  body: string
  author: string
  commentId: number
  slack?: { channel: string; threadTs: string }
}

/** El comentario de una persona que trae el evento, o `undefined` si no es uno. */
export function humanComment(drop: DroppedEvent): CommentEvent | undefined {
  if (drop.event.type !== 'issue_comment') return undefined
  const payload = (drop.event.payload ?? {}) as Record<string, unknown>
  const { owner, repo, body, author, commentId } = payload
  if (typeof owner !== 'string' || !SAFE_SEGMENT.test(owner)) return undefined
  if (typeof repo !== 'string' || !SAFE_SEGMENT.test(repo)) return undefined
  if (typeof body !== 'string' || typeof author !== 'string') return undefined
  if (!isHumanComment(body, author)) return undefined
  if (payload.source === 'slack') {
    const slack = payload.slack as { channel?: unknown; threadTs?: unknown } | undefined
    if (typeof slack?.channel !== 'string' || typeof slack.threadTs !== 'string') return undefined
    return {
      owner,
      repo,
      body,
      author,
      commentId: Number(commentId),
      slack: { channel: slack.channel, threadTs: slack.threadTs },
    }
  }
  if (typeof commentId !== 'number') return undefined
  return { owner, repo, body, author, commentId }
}

/**
 * Lo que lee la persona: corto y sin jerga. El motivo técnico (la pipeline, el `when`) queda en la
 * traza y en el `closeReason` de la ejecución, no acá. `what` es cómo se nombra lo que escribió
 * (un link en GitHub).
 */
export const DROP_TEXTS = {
  skipped: (what: string) =>
    `⏭️ ${what} llegó mientras un agente trabajaba y no se atendió. Escribilo de nuevo cuando termine.`,
  superseded: (what: string, column: string | undefined) =>
    column
      ? `⏭️ ${what} esperó su turno, pero la tarea ya pasó a ${column} y no aplica. Si sigue haciendo falta, escribilo de nuevo.`
      : `⏭️ ${what} esperó su turno, pero cuando le tocó ya no aplicaba. Si sigue haciendo falta, escribilo de nuevo.`,
}

/** Por qué no corrió, en palabras. */
export function dropNoticeText(drop: DroppedEvent, what: string): string {
  if (drop.reason === 'skipped') return DROP_TEXTS.skipped(what)
  const item = (drop.current?.payload as { item?: { status?: unknown } } | undefined)?.item
  return DROP_TEXTS.superseded(what, typeof item?.status === 'string' ? item.status : undefined)
}

/** El `dropped` del engine: avisa a la persona, sin esperar ni tumbar nada si falla. */
export function noticeDropped(ports: DropNoticePorts): NonNullable<EventFeedback['dropped']> {
  return (drop) => {
    const comment = humanComment(drop)
    if (!comment) return
    post(ports, drop, comment).catch((err: unknown) => {
      ports.log(
        `no pude avisar que el comentario de ${comment.author} en ${comment.owner}/${comment.repo} no corrió: ${err instanceof Error ? err.message : String(err)}`,
      )
    })
  }
}

async function post(ports: DropNoticePorts, drop: DroppedEvent, comment: CommentEvent) {
  if (comment.slack) {
    if (!ports.slack?.enabled) return
    await ports.slack.postMessage({
      channel: comment.slack.channel,
      threadTs: comment.slack.threadTs,
      text: dropNoticeText(drop, 'Tu mensaje'),
    })
    return
  }
  const github = ports.github(comment.owner, comment.repo)
  // El issue o el PR donde está el comentario: un comentario en un PR llega con la task del issue.
  const { issue_url: issueUrl, html_url: htmlUrl } = await github.requestJson<{
    issue_url: string
    html_url: string
  }>(`/repos/${comment.owner}/${comment.repo}/issues/comments/${comment.commentId}`)
  const number = /\/issues\/(\d+)$/.exec(issueUrl)?.[1]
  if (!number) throw new Error(`no entiendo el issue_url del comentario: ${issueUrl}`)
  await github.requestJson(`/repos/${comment.owner}/${comment.repo}/issues/${number}/comments`, {
    method: 'POST',
    body: JSON.stringify({
      body: `${DROP_MARK}\n${dropNoticeText(drop, `[Tu comentario](${htmlUrl})`)}`,
    }),
  })
}
