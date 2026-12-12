/**
 * Lo que una persona hace sobre una tarea desde la bandeja (o confirmando lo que propuso el
 * asistente): mergear, aprobar el PRD, devolverla, contestar y destrabar, comentar, cerrar un PR,
 * relanzar, reintentar, re-ejecutar el review o la etapa, o pedirle al agente que pare. Lo que toca GitHub va con el token de ESA persona — el movimiento
 * queda a su nombre en el board — y sólo si la bandeja dice que la acción aplica a la tarea.
 */
import type { Action, PipelineExecutionContext } from '@ia-flow/agent-engine'
import { GithubClient } from '@ia-flow/github-api'
import { GithubTokenAuth } from '@ia-flow/github-auth'
import {
  type BoardWriter,
  closesIssue,
  UpdateIssueAction,
  type UpdateIssueInput,
} from '@ia-flow/github-tools'
import type { BuiltinTaskAction, TaskActionRequest, TaskActionResult } from '@ia-flow/shared'
import { createLogger } from '@ia-flow/telemetry'
import type { Boards } from '../board/Boards.js'
import type { InboxSettings } from './InboxSection.js'
import type { InboxService } from './InboxService.js'
import { assertCanPush, type IssueTarget, parseRef } from './pushAccess.js'
import type { TaskActionDef, TaskActionDefs } from './TaskActionDef.js'
import { TaskActionError } from './TaskActionError.js'
import { runTaskAction, type TaskFacts } from './TaskActionRunner.js'

export interface TaskActionsOptions {
  inbox: Pick<InboxService, 'item' | 'taskFacts'>
  /** El board de cada proyecto: dónde se escribe el cambio de columna, con la identidad de la persona. */
  boards: Pick<Boards, 'writerFor'>
  settings: Pick<InboxSettings, 'labels' | 'statuses' | 'mergeMethod'>
  /** Las `taskActions` declaradas por un proyecto: mandan sobre las que trae el runner. */
  taskActions(projectId: string): TaskActionDefs
  /** Arma una action del catálogo de un proyecto con la identidad de la persona. */
  instantiate(projectId: string, name: string, client: GithubClient): Action
  /** Vuelve a despachar el último evento de la tarea (relanzar, reintentar). */
  redispatch(ref: string, by: string): Promise<string>
  /** Vuelve a correr el pipeline de Review, como si la card acabara de llegar ahí. */
  rerunReview(ref: string, by: string): Promise<string>
  /** Vuelve a correr el pipeline de la columna en la que está la card. */
  rerunStage(ref: string, by: string): Promise<string>
  /** Le pide al agente que corre para la tarea que termine (suave: lo lee en su próxima vuelta). */
  stop(ref: string, by: string): string
  /** La columna a la que vuelve una tarea trabada (la de la ejecución que falló), si se sabe.
   *  `current` es la columna en la que está la card ahora. */
  resumeStage(ref: string, current?: string): string | undefined
  /** Después de un cambio: que la bandeja relea el board. */
  changed(ref: string): void
  /** El comentario que la bandeja publicó a nombre de la persona ("Responder y destrabar"): el
   *  intake no lo re-publica al destrabar la tarea, porque la acción ya la devuelve a su etapa. */
  noteUserComment?(commentId: number): void
  fetchImpl?: typeof fetch
}

export { TaskActionError }

/** Por qué GitHub no deja mergear un PR, según su `mergeable_state`. */
const UNMERGEABLE: Record<string, string> = {
  blocked: 'le faltan checks o reviews requeridos',
  dirty: 'tiene conflictos con la rama base',
  behind: 'está desactualizado respecto a la rama base',
  draft: 'es un borrador',
  unknown: 'GitHub todavía está calculando su estado, reintenta en unos segundos',
}

/**
 * Que el PR esté apto para mergear según GitHub ANTES de pedir el merge. El `PUT /merge` con el
 * token de un admin se salta la branch protection cuando `enforce_admins` está apagado (en la web
 * pide marcar "merge without waiting"; la API no): la bandeja no puede depender de esa config.
 * `unstable` (fallan checks NO requeridos) sí pasa: GitHub también lo deja mergear.
 */
async function assertMergeable(
  client: GithubClient,
  target: IssueTarget,
  pr: number,
): Promise<void> {
  const data = await client.requestJson<{ mergeable_state?: string; draft?: boolean }>(
    `/repos/${target.owner}/${target.repo}/pulls/${pr}`,
  )
  const state = data.draft ? 'draft' : (data.mergeable_state ?? 'unknown')
  const reason = UNMERGEABLE[state]
  if (reason) {
    throw new TaskActionError(`PR #${pr} no se puede mergear: ${reason} (${state})`, 409)
  }
}

/**
 * Cierra `pr` sin mergear, si es de la tarea: el de la card, u otro abierto del mismo repo que
 * cierra el issue (`Closes #n`) — el caso de un duplicado. Con `comment`, lo deja antes en el PR.
 */
async function closePullRequest(
  client: GithubClient,
  target: IssueTarget,
  pr: number,
  cardPr: number | undefined,
  comment: string,
): Promise<string> {
  const repo = `/repos/${target.owner}/${target.repo}`
  const data = await client.requestJson<{ state?: string; body?: string | null }>(
    `${repo}/pulls/${pr}`,
  )
  if (data.state !== 'open') throw new TaskActionError(`PR #${pr} no está abierto`, 409)
  if (pr !== cardPr && !closesIssue(data.body ?? '', target)) {
    throw new TaskActionError(
      `PR #${pr} no es de ${target.owner}/${target.repo}#${target.number}: no es el de la card ni lo cierra`,
      409,
    )
  }
  if (comment) {
    await client.requestJson(`${repo}/issues/${pr}/comments`, {
      method: 'POST',
      body: JSON.stringify({ body: comment }),
    })
  }
  await client.requestJson(`${repo}/pulls/${pr}`, {
    method: 'PATCH',
    body: JSON.stringify({ state: 'closed' }),
  })
  return `PR #${pr} cerrado`
}

/** `UpdateIssueAction` fuera de una pipeline: el issue lo fija la bandeja, no un evento. */
const NO_CTX = {} as PipelineExecutionContext

export class TaskActions {
  readonly log = createLogger('runner.task-actions')

  constructor(private readonly options: TaskActionsOptions) {}

  async run(
    ref: string,
    request: TaskActionRequest,
    github: { token: string; login: string },
  ): Promise<TaskActionResult> {
    const item = await this.options.inbox.item(ref)
    if (!item) throw new TaskActionError(`${ref} no está en ningún board de este runner`, 404)
    if (!item.actions.includes(request.action)) {
      throw new TaskActionError(
        `"${request.action}" no aplica a ${ref} ahora (${item.why}). Aplica: ${item.actions.join(', ') || 'nada'}`,
        409,
      )
    }
    const client = new GithubClient({
      auth: new GithubTokenAuth(github.token),
      ...(this.options.fetchImpl ? { fetchImpl: this.options.fetchImpl } : {}),
    })
    // Lo que se puede rechazar sin preguntarle nada a GitHub, antes.
    if (
      (request.action === 'answer_and_unblock' || request.action === 'comment') &&
      !request.comment?.trim()
    ) {
      throw new TaskActionError(`${request.action} necesita el comentario`, 400)
    }
    const declared = this.options.taskActions(item.project_id)[request.action]
    if (declared?.input?.comment === 'required' && !request.comment?.trim()) {
      throw new TaskActionError('esta acción necesita el comentario', 400)
    }
    await assertCanPush(client, parseRef(ref), github.login)
    const message = declared
      ? await this.runDeclared(request.action, declared, ref, request, client, {
          projectId: item.project_id,
          login: github.login,
          status: item.status,
        })
      : await this.apply(request, ref, client, {
          board: this.options.boards.writerFor(item.project_id, client),
          pr: item.pr?.number,
          login: github.login,
          status: item.status,
        })
    this.log.info(`${github.login}: ${request.action} sobre ${ref} → ${message}`, {
      'ia.issue': ref,
      'ia.task_action': request.action,
      'ia.github.login': github.login,
    })
    this.options.changed(ref)
    return { ok: true, message, github_login: github.login }
  }

  private async apply(
    request: TaskActionRequest,
    ref: string,
    client: GithubClient,
    {
      board,
      pr,
      login,
      status,
    }: {
      board: BoardWriter | undefined
      pr: number | undefined
      login: string
      /** La columna en la que está la card. */
      status: string | undefined
    },
  ): Promise<string> {
    const target = parseRef(ref)
    const { labels, statuses } = this.options.settings
    const update = (input: UpdateIssueInput) =>
      new UpdateIssueAction({
        client,
        ...(board ? { board } : {}),
        issue: () => target,
      }).execute(input, NO_CTX)
    const unblock = () => update({ removeLabels: [labels.blocked] })
    const postComment = async () => {
      const posted = await client.requestJson<{ id?: number }>(
        `/repos/${target.owner}/${target.repo}/issues/${target.number}/comments`,
        { method: 'POST', body: JSON.stringify({ body: request.comment?.trim() ?? '' }) },
      )
      if (typeof posted?.id === 'number') this.options.noteUserComment?.(posted.id)
      return posted
    }
    const action = request.action as BuiltinTaskAction
    switch (action) {
      case 'merge': {
        if (pr === undefined) throw new TaskActionError(`${ref} no tiene un PR abierto`, 409)
        await assertMergeable(client, target, pr)
        await client.requestJson(`/repos/${target.owner}/${target.repo}/pulls/${pr}/merge`, {
          method: 'PUT',
          body: JSON.stringify({ merge_method: this.options.settings.mergeMethod }),
        })
        return `PR #${pr} mergeado`
      }
      case 'approve_prd':
        return update({ status: statuses.build })
      // Con texto (los cambios que pide la persona), el comentario primero y después la columna:
      // el pipeline de Refine que arranca con el cambio de columna lo lee en `task.comments`.
      case 'back_to_refine': {
        if (!request.comment?.trim()) return update({ status: statuses.refine })
        await postComment()
        await update({ status: statuses.refine })
        return `comentado y de vuelta en ${statuses.refine}`
      }
      case 'answer_and_unblock': {
        // Sin `redispatch`: devolver la tarea a su etapa con `blocked` ya quitado es un cambio de
        // columna, y ese evento arranca el pipeline de la etapa, que lee la respuesta en
        // `task.comments`. El orden es el que hace que funcione: el comentario PRIMERO (el intake
        // descarta los eventos de un issue `blocked`: no dispara además el pipeline de
        // comentarios), después el label y por último la columna. `update_issue` cambia la columna
        // antes que los labels, así que en un solo update el evento de la columna llegaría con
        // `blocked` puesto y el pipeline de la etapa lo ignoraría.
        const stage = this.options.resumeStage(ref, status)
        if (!stage) {
          throw new TaskActionError(
            `no sé a qué etapa devolver ${ref}: no encuentro la ejecución que falló`,
            409,
          )
        }
        await postComment()
        await unblock()
        await update({ status: stage })
        return `comentado, sin ${labels.blocked} y de vuelta en ${stage}`
      }
      case 'relaunch':
        return this.options.redispatch(ref, login)
      case 'retry': {
        await unblock()
        return this.options.redispatch(ref, login)
      }
      case 'stop':
        return this.options.stop(ref, login)
      case 'rerun_review':
        return this.options.rerunReview(ref, login)
      case 'rerun_stage':
        return this.options.rerunStage(ref, login)
      // Como si la persona comentara en GitHub: el pipeline de comentarios decide qué hacer, y con
      // un agente trabajando, su `ifRunning`.
      case 'comment':
        await postComment()
        return `comentado en ${ref}`
      case 'close_pr': {
        const number = request.pr ?? pr
        if (number === undefined) throw new TaskActionError(`${ref} no tiene un PR abierto`, 409)
        return closePullRequest(client, target, number, pr, request.comment?.trim() ?? '')
      }
      default:
        throw new TaskActionError(
          `"${String(action)}" no es una acción que este runner conozca`,
          400,
        )
    }
  }

  /** Una acción que declaró el proyecto: su cadena de actions, con la identidad de la persona. */
  private async runDeclared(
    id: string,
    def: TaskActionDef,
    ref: string,
    request: TaskActionRequest,
    client: GithubClient,
    who: { projectId: string; login: string; status: string | undefined },
  ): Promise<string> {
    const facts: TaskFacts | undefined = await this.options.inbox.taskFacts(ref)
    if (!facts) throw new TaskActionError(`${ref} no está en ningún board de este runner`, 404)
    const stage = this.options.resumeStage(ref, who.status)
    const done = await runTaskAction({
      def,
      id,
      issue: parseRef(ref),
      facts,
      input: { ...(request.comment?.trim() ? { comment: request.comment.trim() } : {}) },
      actor: who.login,
      ...(stage ? { resumeStage: stage } : {}),
      instantiate: (name) => this.options.instantiate(who.projectId, name, client),
    })
    return `${def.label}: ${done.join(' · ')}`
  }
}
