/**
 * Cómo corre un subagente según quién lo pide: una persona por Slack (su repo, en solo lectura) o
 * una task sin persona (su worktree), y si escribe ahí (`allowWrite`). Puro: sin I/O.
 */
import type { PipelineExecutionContext } from '@ia-flow/agent-engine'
import type { SubagentRequest } from '@ia-flow/agent-engine-definitions'
import type { SlackUserDirectory } from '@ia-flow/slack-api'
import { requesterOf, slackAuthorOf } from './delegateAccess.js'

export type TaskMode = { kind: 'task'; task: { id: string; owner: string; repo: string } }
export type Mode =
  | { kind: 'person'; login: string; repo: { owner: string; repo: string } }
  | TaskMode

const OWNER_REPO = /^([\w.-]+)\/([\w.-]+)$/

const str = (value: unknown): string | undefined =>
  typeof value === 'string' && value !== '' ? value : undefined

/** El canal de Slack del pedido: el de un `slack.message`, o el del hilo de un comentario. */
export function channelOf(payload: unknown): string | undefined {
  const raw = (payload ?? {}) as Record<string, unknown>
  return str(raw.channel) ?? str((raw.slack as Record<string, unknown> | undefined)?.channel)
}

/** La task del evento de quien llama, si corre en la de una: su id y su repo. */
function taskOf(payload: unknown): TaskMode['task'] | undefined {
  const raw = (payload ?? {}) as Record<string, unknown>
  const id = str((raw.task as Record<string, unknown> | undefined)?.id)
  const owner = str(raw.owner)
  const repo = str(raw.repo)
  return id && owner && repo ? { id, owner, repo } : undefined
}

/** Quién pide manda: una persona por Slack → su modo estricto, aunque haya task. */
export function modeOf(
  request: SubagentRequest,
  asked: string | undefined,
  ctx: PipelineExecutionContext,
  deps: { users: SlackUserDirectory; reposOf(sourceId: string): string[] },
): Mode {
  const login = requesterOf(ctx.event, deps.users)
  if (login) {
    return { kind: 'person', login, repo: repoIn(request, asked, deps.reposOf(request.sourceId)) }
  }
  // Una persona de Slack que no está en `slack.users`, aunque escriba en el hilo de una task: sin
  // saber quién es, no se mira su permiso, así que no se delega.
  if (slackAuthorOf(ctx.event)) {
    throw new Error(
      `${request.name}: lo pide una persona de Slack que no está en slack.users: no se delega`,
    )
  }
  const task = taskOf(ctx.event.payload)
  if (!task) {
    throw new Error(
      `${request.name}: no hay a nombre de quién leer (ni una persona por Slack en slack.users, ni una task): no corre`,
    )
  }
  if (asked && asked.toLowerCase() !== `${task.owner}/${task.repo}`.toLowerCase()) {
    throw new Error(`${request.name}: dentro de una task lee su repo (${task.owner}/${task.repo})`)
  }
  return { kind: 'task', task }
}

/** `asked` como está en el catálogo de la fuente (`repos`), o por qué no. */
function repoIn(
  request: SubagentRequest,
  asked: string | undefined,
  repos: string[],
): { owner: string; repo: string } {
  const known = repos.find(
    (candidate) => candidate.toLowerCase() === (asked ?? '').trim().toLowerCase(),
  )
  const match = known ? OWNER_REPO.exec(known) : undefined
  if (!match) {
    throw new Error(
      `${request.name}: "${asked ?? ''}" no es un repo de este proyecto. Elegí uno de: ${repos.join(', ') || 'ninguno'}`,
    )
  }
  return { owner: match[1] as string, repo: match[2] as string }
}

/** Los ids con los que un subagente puede escribir (`allowWrite`), si alguno. */
export const writeIds = (request: SubagentRequest) =>
  request.writes.map((entry) => ('action' in entry ? entry.action : entry).id)

/**
 * Si el subagente escribe en esta corrida: sólo con `allowWrite`, dentro de una task y sin una
 * persona de por medio (Slack o una sesión de la web). `ignored` dice por qué sólo lee, si tenía
 * `allowWrite`.
 */
export function writesIn(
  request: SubagentRequest,
  ctx: PipelineExecutionContext,
  mode: Mode,
): { write: boolean; ignored?: string } {
  if (writeIds(request).length === 0) return { write: false }
  if (mode.kind === 'person')
    return { write: false, ignored: `lo pide una persona (@${mode.login})` }
  if (hasWebSession(ctx)) return { write: false, ignored: 'lo pide una sesión de la web' }
  return { write: true }
}

/** Lo pide una sesión de la web (el asistente): una persona, aunque no sea de Slack. */
const hasWebSession = (ctx: PipelineExecutionContext) =>
  typeof (ctx.event.payload as Record<string, unknown> | undefined)?.session === 'string'
