/**
 * El evento de una task (`taskPayload`), con la forma que filtran las pipelines y leen los prompts:
 * lo que `resolve_task` arma con lo que leyó de GitHub — puro, sin I/O. Las formas de GitHub
 * (card, issues, PR) son de `@ia-flow/github-tools`.
 */
import {
  type Card,
  type OpenPr,
  type RawComment,
  type RawReview,
  type RawThread,
  rollupCi,
  type Stack,
  taskNews,
  taskTimeline,
} from '@ia-flow/github-tools'
import { isHumanAuthor } from './heldComments.js'
import { assemblePayload, type EventArgs } from './payload.js'
import { type RepoPromptEntry, repoPromptsText } from './repoPrompts.js'
import { reviewThreadFacts } from './reviewFacts.js'
import { refOfUrl } from './stack.js'

type Input = Record<string, unknown>

/** `pr.*` con la forma que arma un evento de PR (locate.ts), a partir del PR abierto de la task. */
function eventPr(pr: OpenPr) {
  return {
    number: pr.number,
    title: pr.title,
    state: 'open',
    author: pr.author,
    head: { ref: pr.headRef, sha: pr.headSha },
    base: { ref: pr.baseRef },
    url: pr.url,
  }
}

/** Lo que `resolve-task.yaml` junta de GitHub para una task. */
export interface TaskInput {
  /** El evento a emitir (`issue_comment`, `issue.status_changed`, …). */
  emit: string
  owner: string
  repo: string
  number: number
  /** El PR del evento, si trae uno. */
  pr?: number
  /** Pisa el status del board (el `to` de un cambio de Status que el board todavía no refleja). */
  status?: string
  /** Campos propios del evento, en la raíz del payload. */
  extra?: Input
  comment?: { body: string; author: string; id: number }
  /** Un issue que se acaba de cerrar: no cuenta como bloqueador aunque GitHub todavía no lo haya
   *  cerrado — el webhook del merge puede llegar antes que el cierre. */
  closedBlocker?: string
  card: Card
  /** La task ES un PR que no cierra ningún issue (`resolve_task` → `pullRequestsWithoutIssue`):
   *  sin card en el board, `number` es el del PR y su "issue" es el PR leído por REST. */
  pullRequestOnly?: boolean
  issue: {
    title: string
    body?: string | null
    html_url: string
    labels: Array<{ name: string } | string>
    user?: { login: string; type?: string } | null
    assignees?: Array<{ login: string; type?: string }> | null
  }
  blockers?: Array<{ number: number; title: string; state: string; html_url: string }>
  issueComments?: RawComment[]
  openPr?: OpenPr
  prComments?: RawComment[]
  threads?: RawThread[]
  /** Cuántos hilos tiene el PR (`threads` trae los últimos 30): `threads.truncated`. */
  threadsTotal?: number
  reviews?: RawReview[]
  checks?: Array<{ status: string; conclusion: string | null }>
  statuses?: Array<{ state: string; context?: string }>
  requiredChecks?: string[]
  workflowRuns?: Array<{ status: string }>
  projectId: string
  /** Con `stacking` en el proyecto y su label en la task: qué blockers la siguen frenando y sobre
   *  qué rama se apila (`stackOf`). Sin esto, frena cualquier blocker abierto. */
  stack?: Stack
  /** Con `refinedStatuses` en el intake: si cada prerrequisito abierto ya está refinado
   *  (`item.blockersRefined`, ver `refinedBlockers.ts`). Sin él, el campo no viaja. */
  blockersRefined?: boolean
  /** Cuándo arrancó la última corrida cerrada de la task (ISO). Con esto el evento trae
   *  `task.lastRunAt` y `task.news`: lo del timeline posterior, para empezar por las novedades. */
  lastRunAt?: string
  /** La rama de la task (`task.branch`). */
  branch: string
  /** `{{project.repos}}` de los prompts. */
  repos: string
  /** El catálogo de repos con sus notas: de acá sale `{{task.repo_prompts}}`, sólo con las del
   *  repo de la task. */
  repoPrompts?: readonly RepoPromptEntry[]
}

/** `item.blocked`: hay prerrequisitos abiertos. `item.kind`: `pr` para una task que es sólo un PR
 *  (sin card ni PRD), `issue` para el resto. `item.blockersRefined`: los prerrequisitos abiertos ya
 *  tienen PRD (sólo con `refinedStatuses` en el intake). */
/** `task.lastRunAt` y `task.news` (lo del timeline posterior a la última corrida): sólo si la task
 *  ya corrió alguna vez. */
function sinceLastRun(input: TaskInput) {
  if (!input.lastRunAt) return {}
  return {
    lastRunAt: input.lastRunAt,
    news: taskNews({ ...input, pr: input.openPr?.number }, input.lastRunAt),
  }
}

/**
 * A quién se le habla cuando la task necesita a una persona (`task.owner`): el primer assignee que
 * es una persona y, si no hay, el autor del issue si lo es. Un bot nunca: sin persona, `undefined`.
 */
export function issueOwner(issue: TaskInput['issue']): string | undefined {
  const people = [...(issue.assignees ?? []), ...(issue.user ? [issue.user] : [])]
  return people.find((person) => isHumanAuthor(person.login, person.type))?.login
}

/** `{ owner }` si la task tiene una persona a quien mencionar; si no, el campo no viaja. */
function ownerOf(issue: TaskInput['issue']): { owner?: string } {
  const owner = issueOwner(issue)
  return owner ? { owner } : {}
}

function itemExtra(input: TaskInput, blocked: boolean) {
  return {
    blocked,
    kind: input.pullRequestOnly ? 'pr' : 'issue',
    ...(input.blockersRefined !== undefined ? { blockersRefined: input.blockersRefined } : {}),
  }
}

/** Un `to` sin valor (GitHub no siempre lo manda en un cambio de Status) es el status que quedó. */
function withStatus(extra: Input | undefined, status: string | undefined): Input | undefined {
  return extra && 'to' in extra && extra.to === undefined ? { ...extra, to: status } : extra
}

/**
 * Un `pull_request_review` suma a su `review` (lo del webhook, `locate`) los hechos de los hilos
 * del PR, y `threads` en la raíz (`reviewThreadFacts`), si el intake los leyó. Cualquier otro
 * evento, tal cual.
 */
function withReviewFacts(input: TaskInput, extra: Input | undefined): Input | undefined {
  const review = extra?.review as Input | undefined
  if (input.emit !== 'pull_request_review' || !Number.isFinite(review?.id)) return extra
  // Sin hilos leídos (el PR ya no está abierto) no hay hechos: unos conteos en 0 mentirían.
  if (input.threads === undefined) return extra
  const facts = reviewThreadFacts(review?.id as number, input.threads ?? [], input.threadsTotal)
  return { ...extra, review: { ...review, ...facts.review }, threads: facts.threads }
}

export function taskPayload(input: TaskInput) {
  const open = (input.blockers ?? []).filter(
    (b) => b.state === 'open' && b.html_url !== input.closedBlocker,
  )
  // Apilada, sólo frena lo que todavía no está construido.
  const pending = input.stack ? new Set(input.stack.pending) : undefined
  const blockers = pending ? open.filter((b) => pending.has(refOfUrl(b.html_url))) : open
  const status = input.status ?? input.card.status
  const own = withReviewFacts(input, withStatus(input.extra, status))
  // Un evento sin PR propio (la card que llega a Review) ve el PR abierto de la task en `pr.*`,
  // con la forma de un evento de PR: un prompt que lo lee no depende de qué lo disparó.
  const extra = input.pr === undefined && input.openPr ? { pr: eventPr(input.openPr), ...own } : own
  const args: EventArgs = {
    eventType: input.emit,
    owner: input.owner,
    repo: input.repo,
    number: input.number,
    status,
    type: input.card.type,
    labels: [],
    author: input.comment?.author ?? '',
    commentId: input.comment?.id ?? 0,
    ...(input.comment ? { comment: input.comment.body } : {}),
    ...(input.pr !== undefined ? { pr: input.pr } : {}),
    ...(extra ? { extra } : {}),
    taskExtra: {
      comments: taskTimeline({ ...input, pr: input.openPr?.number }),
      ci: input.openPr
        ? rollupCi(
            input.checks ?? [],
            (input.statuses ?? []).map((s) => s.state),
            input.workflowRuns ?? [],
            {
              contexts: input.requiredChecks ?? [],
              statusContexts: (input.statuses ?? []).flatMap((s) => (s.context ? [s.context] : [])),
            },
          )
        : '',
      ...(input.openPr ? { pr: input.openPr } : {}),
      // `{{task.blockers}}`: qué la frena, legible para el prompt.
      blockers: blockers.map((b) => `#${b.number} ${b.title} (${b.html_url})`).join('\n'),
      // `task.stack`: la rama del prerrequisito sobre la que sale la suya (`link_branch`,
      // `ensure_pull_request`).
      ...(input.stack?.base ? { stack: input.stack.base } : {}),
      ...ownerOf(input.issue),
      ...sinceLastRun(input),
    },
    // Lo que filtran las pipelines en `item.*`.
    itemExtra: itemExtra(input, blockers.length > 0),
  }
  const issue = {
    title: input.issue.title,
    body: input.issue.body ?? '',
    url: input.issue.html_url,
    labels: input.issue.labels.map((label) => (typeof label === 'string' ? label : label.name)),
  }
  const task = `${input.owner}/${input.repo}#${input.number}`
  return {
    type: input.emit,
    blocked: blockers.length > 0,
    payload: assemblePayload(args, issue, {
      repos: input.repos,
      branch: input.branch,
      // Los repos de la task son los de `item.repos`: hoy, el del issue.
      repoPrompts: repoPromptsText(input.repoPrompts, input.owner, [input.repo]),
    }),
    // `repo`/`issue` además del proyecto: la telemetría los hereda a todo lo que corre debajo.
    // `kind: pr` en una task sin card: lo que mira el board (la marca "en curso") la salta.
    scope: {
      projectId: input.projectId,
      repo: `${input.owner}/${input.repo}`,
      issue: task,
      ...(input.pullRequestOnly ? { kind: 'pr' } : {}),
    },
  }
}
