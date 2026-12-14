/**
 * La aprobación con una reacción en el hilo de una task (`slack.reaction` → `task.approved`): un ✅
 * sobre cualquier mensaje del hilo —el pedido, el PRD que pidió review el refiner— aprueba la task
 * si quien reacciona está asignado al issue. Qué hacer con la aprobación (mover la card a Build) es
 * de la pipeline del deploy que escucha `task.approved`, no de acá.
 *
 *  - De un asignado (su login sale de `slack.users`): `task.approved` con `approvedBy`.
 *  - De otra persona, o de alguien que `slack.users` no mapea: no cuenta, y se le dice en el hilo.
 *  - Del bot (los agentes publican y reaccionan como él): el socket ya la descartó.
 *
 * Una aprobación en TEXTO no pasa por acá: sigue como `issue_comment` (`slack.ts`), con
 * `isAssignee` para el `when` de la pipeline.
 */
import { createEvent, type DomainEvent } from '@ia-flow/agent-engine'
import type { Location } from '@ia-flow/github-webhook'
import { githubLoginOf } from '@ia-flow/slack-api'
import type { SlackReactionEvent } from '@ia-flow/slack-socket'
import { ISSUE_REF, type SlackLocateDeps, taskMessage } from './slack.js'

export const SLACK_REACTION = 'slack.reaction'
export const TASK_APPROVED = 'task.approved'

/** Los emojis que aprueban (`:white_check_mark:` ✅ y `:heavy_check_mark:` ✔️). */
export const APPROVAL_REACTIONS: readonly string[] = ['white_check_mark', 'heavy_check_mark']

const text = (value: unknown): string | undefined =>
  typeof value === 'string' && value !== '' ? value : undefined

export function isApproval(reaction: string): boolean {
  return APPROVAL_REACTIONS.includes(reaction)
}

/** El `slack.reaction` de una reacción. El hilo todavía no se sabe: la reacción no trae su raíz. */
export function slackReactionEvent(
  reaction: SlackReactionEvent,
): DomainEvent<Record<string, unknown>> {
  return createEvent(
    SLACK_REACTION,
    {
      channel: reaction.channel,
      ts: reaction.ts,
      author: reaction.user,
      reaction: reaction.reaction,
      eventId: reaction.eventId,
      ...(reaction.itemUser ? { itemUser: reaction.itemUser } : {}),
    },
    { scope: { source: 'slack', channel: reaction.channel } },
  )
}

/** Lo que se le contesta en el hilo a quien aprueba sin estar asignado. */
export function notAssigneeNotice(author: string, assignees: readonly string[]): string {
  const who = assignees.length > 0 ? assignees.join(', ') : 'nadie todavía'
  return `<@${author}> tu ✅ no aprueba la tarea: sólo cuenta el de un asignado del issue (${who}).`
}

/** Lo que se le contesta a quien `slack.users` no conoce: sin su login no se sabe si está asignado. */
export function unknownUserNotice(author: string): string {
  return `<@${author}> tu ✅ no aprueba la tarea: no sé cuál es tu usuario de GitHub (falta en \`slack.users\`).`
}

/** De un `slack.reaction` a la task que aprueba, o a un `skip` (con el aviso ya dado si hacía falta). */
export async function locateSlackReaction(
  raw: Record<string, unknown>,
  deps: SlackLocateDeps,
): Promise<Location> {
  const channel = text(raw.channel)
  const ts = text(raw.ts)
  const author = text(raw.author)
  const reaction = text(raw.reaction)
  if (!channel || !ts || !author || !reaction) return { skip: 'slack.reaction incompleto' }
  if (!isApproval(reaction)) return { skip: `:${reaction}: no aprueba` }
  if (!deps.approvals) return { skip: 'sin asignados ni hilo para juzgar la aprobación' }
  // `conversations.replies` con el `ts` de cualquier mensaje del hilo devuelve el hilo entero.
  const messages = await deps.threads.messagesOf(channel, ts)
  const source = taskMessage(messages)
  const issue = source === undefined ? null : ISSUE_REF.exec(source)
  if (!issue) return { skip: 'la reacción no es en el hilo de un issue del bot' }
  const [, owner, repo, number] = issue as unknown as [string, string, string, string]
  const threadTs = messages[0]?.ts ?? ts
  const login = githubLoginOf(author, deps.users)
  if (!login) {
    await deps.approvals.reply(channel, threadTs, unknownUserNotice(author))
    return { skip: `${author} no está en slack.users` }
  }
  const assignees = await deps.approvals.assigneesOf(owner, repo, Number(number))
  if (!assignees.some((assignee) => assignee.toLowerCase() === login.toLowerCase())) {
    await deps.approvals.reply(channel, threadTs, notAssigneeNotice(author, assignees))
    return { skip: `${login} no está asignado a ${owner}/${repo}#${number}` }
  }
  const thread = await deps.threads.permalink(channel, threadTs)
  return {
    owner,
    repo,
    number: Number(number),
    emit: TASK_APPROVED,
    extra: {
      approvedBy: login,
      reaction,
      source: 'slack',
      slack: { channel, threadTs, thread },
    },
  }
}
