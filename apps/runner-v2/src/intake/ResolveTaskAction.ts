import {
  Action,
  Condition,
  type DomainEvent,
  deriveEvent,
  type PipelineExecutionContext,
} from '@ia-flow/agent-engine'
import { ConditionRows, ConditionRowsWithoutRefs } from '@ia-flow/agent-engine-definitions'
import {
  type BoardCard,
  type BoardRef,
  type GithubTaskReader,
  type IntakeBoard,
  issueRefs,
  ProjectsV2Intake,
} from '@ia-flow/github-tools'
import {
  closedIssue,
  type EventFields,
  type Location,
  locate,
  mergedPullRequest,
} from '@ia-flow/github-webhook'
import { z } from 'zod'
import { TaskBranches } from './branch.js'
import { heldComments, isHumanComment } from './heldComments.js'
import { eventMessage } from './message.js'
import {
  type ChildLocation,
  labelToParent,
  notifyParent,
  type ParentPort,
  type Resolved,
  statusToParent,
} from './parentEvents.js'
import { blockersRefined, notifyBlockersRefined } from './refinedBlockers.js'
import { notifyRelatedMerged } from './relatedMerged.js'
import type { RepoPromptEntry } from './repoPrompts.js'
import {
  Announced,
  boardTasksWithPr,
  type ConflictScope,
  notifySiblingConflicts,
  type SiblingPort,
} from './siblingConflicts.js'
import { locateSlack, type SlackLocateDeps } from './slack.js'
import { stackedOn, taskStack } from './stack.js'
import { taskPayload } from './task.js'
import { type MergedPr, notifyDependents } from './unblock.js'

/** Un proyecto para el que resuelve: su board, su prefijo de rama y su catálogo de repos. */
export interface ResolveTaskProject {
  id: string
  board: BoardRef
  /** Con prefijo, la rama de la task es `<prefijo><número>`; sin él, como ia-flow (ver
   *  `TaskBranches`). */
  branchPrefix?: string
  /** `owner/repo` de cada repo del catálogo. */
  repos: string[]
  /** `{{project.repos}}` de los prompts: el catálogo en texto. */
  reposText: string
  /** Los repos del catálogo con sus notas (`prompt`): `{{task.repo_prompts}}`. */
  repoPrompts?: RepoPromptEntry[]
  /** Las tasks con este label avanzan sobre prerrequisitos construidos (ver `stacking` en
   *  `project.yaml`). */
  stacking?: { label: string }
  /** Cómo lee el intake la card de un issue de este proyecto. Sin esto, la de un Project v2 sobre
   *  `board` (que comparte el cache por webhook del `GithubTaskReader`). */
  intake?: IntakeBoard
  /** Las cards abiertas del board (`notifyRelatedMerged`). Sin esto, ese aviso no publica nada. */
  cards?: () => Promise<BoardCard[]>
  /** Cómo se traduce un webhook crudo a la task y al evento de este proyecto. Sin esto, el `locate`
   *  de `@ia-flow/github-webhook`. */
  locate?: (type: string, raw: Record<string, unknown>) => Location
  /** La instalación de la GitHub App de la que es el proyecto (un ámbito de la App): sólo toma
   *  los webhooks cuyo `installation.id` es éste. Sin esto (los del YAML), todos. */
  installationId?: number
  /** Con qué identidad se lee su task (la de su instalación). Sin esto, el lector del intake. */
  reader?: GithubTaskReader
}

/** El `installation.id` de un webhook de una GitHub App, o `undefined`. */
function installationOf(payload: unknown): number | undefined {
  const installation = (payload as { installation?: { id?: unknown } } | undefined)?.installation
  return typeof installation?.id === 'number' ? installation.id : undefined
}

const Input = z.strictObject({
  /** En vez del evento de la task: `issue.unblocked` para cada task que el merge de este PR dejó
   *  sin prerrequisitos abiertos (`mark_blocked_by`). */
  unblockDependents: z.boolean().optional(),
  /** En vez del evento de la task: `issue.child_closed` sobre el issue PADRE (la épica) del issue
   *  que un `issues.closed` acaba de cerrar —por el merge de su PR o a mano—, con el hijo en
   *  `child` y el motivo en `stateReason`. Es el checkpoint de la épica: quien la planeó revisa
   *  antes de que sigan los demás hijos. */
  notifyParent: z.boolean().optional(),
  /** En vez del evento de la task: `issue.child_status_changed` sobre el issue PADRE cuando un
   *  sub-issue cambia de columna, con el hijo en `child` y la columna en `from`/`to`. Cae sobre la
   *  épica —en su cola, detrás de lo que tenga corriendo—: así la épica se entera de que un hijo
   *  quedó refinado sin que ningún evento del hijo la interrumpa. */
  notifyParentOfStatus: z.boolean().optional(),
  /** Con `notifyParentOfStatus`: cuando el hijo llega a una de estas columnas (`[Refined]`), el
   *  evento de la épica trae `childTitle` y `childPrd` (el body del hijo). Así la revisión de ESE
   *  hijo contra la épica arranca con su PRD en el prompt, no lo busca. */
  childPrdOn: z.array(z.string().min(1)).min(1).optional(),
  /** En vez del evento de la task: `issue.child_labeled` sobre el issue PADRE cuando un sub-issue
   *  recibe uno de estos labels (el `blocked` de un hijo trabado), con el hijo en `child` y el label
   *  en `label`. Así la épica se entera de un hijo que no avanza sin esperar a que alguien lo mire. */
  notifyParentOfLabels: z.array(z.string().min(1)).min(1).optional(),
  /** En vez del evento de la task: `issue.pr_conflict` sobre cada hermano de la épica (mismo repo)
   *  cuyo PR abierto quedó en conflicto con la base por el merge de este PR, con `mergedPr`,
   *  `mergedChild` y `epic`. GitHub no avisa cuando un PR pasa a `DIRTY` (subscriptions#1993).
   *  Con `board`, además cada task abierta del board en ese repo con PR, sea o no hermana (sólo con
   *  `mergedPr`): cualquier merge a la base puede dejarla en conflicto (subscriptions#2261). */
  notifySiblingConflicts: z.union([z.boolean(), z.literal('board')]).optional(),
  /**
   * Qué tasks son de este runner: filas como el `when` de una pipeline (se combinan de izquierda a
   * derecha), contra el evento de la task YA armado —`item.labels`, `item.status`, `item.type`,
   * `task.*` y los campos del evento—. Una task que no cumple no publica nada: ni las pipelines,
   * ni los `injects` de un agente que ya corre, ni una interrupción la ven. Se evalúa antes de
   * proponer la rama (que puede costar un modelo): `task.branch` es la ya conocida, o vacía.
   */
  when: ConditionRows.optional(),
  /**
   * Qué eventos de un PR que NO cierra ningún issue publican igual, con el PR como task: filas
   * como `when`, contra el evento ya armado (`eventType`, `action`, `label`, `item.labels` —los del
   * PR—…). La task no tiene card ni PRD: `item.kind` es `pr`, `item.status` vacío, `number` el del
   * PR, `task.description` su body y `task.branch` su head. Sin esto —o si el evento no cumple—, un
   * PR sin issue se salta, como siempre: abrirlo a cualquier evento (un CI rojo, un comentario)
   * dispararía las pipelines de una task sobre un PR que nadie le pidió a este runner.
   */
  pullRequestsWithoutIssue: ConditionRowsWithoutRefs.optional(),
  /**
   * Las columnas del board que cuentan como "ya tiene PRD" (`[Refined, Build, Review, Done]`). Con
   * esto el evento de la task trae `item.blockersRefined`: cada prerrequisito abierto está en una
   * de ellas. Así un hijo de épica puede esperar a que se REFINEN sus prerrequisitos, no a que se
   * mergeen (eso traba la épica). Sin esto, el campo no viaja y no se lee nada de más.
   */
  refinedStatuses: z.array(z.string().min(1)).min(1).optional(),
  /** En vez del evento de la task: `issue.blockers_refined` a las tasks que bloquea un issue que
   *  acaba de llegar a una columna de `refinedStatuses`, si ya no esperan a ningún otro. */
  notifyBlockersRefined: z.boolean().optional(),
  /** En vez del evento de la task: `issue.related_merged` a cada task del repo del PR mergeado
   *  que está en una de estas columnas, sin PR propio, y cuyo PRD nombra en su zona de impacto
   *  un archivo que el PR cambió (con `mergedPr` y los `files` en común). */
  notifyRelatedMerged: z.array(z.string().min(1)).min(1).optional(),
  /**
   * El label que traba una task (`blocked`). Un comentario de una persona con permiso de escritura
   * en el repo sobre una task con ese label —que el `when` descarta— se publica igual, como
   * `issue.answered`: es la respuesta que la destraba (la pipeline que lo escucha saca el label, y
   * al sacarlo se reponen los comentarios retenidos). El permiso se le pregunta a GitHub en ese
   * momento. Sin esto, un comentario sobre una task trabada sólo queda retenido.
   */
  answerUnblocks: z.string().min(1).optional(),
})

export type { Resolved }

/** Las tasks que toma una sesión local con un label (ver `LocalClaims` del runner): el intake suelta
 *  lo vivo al llegar ese label, y no re-entrega lo retenido al sacarlo. */
export interface LocalClaimPort {
  /** El label; sin él, apagado. */
  readonly label: string | undefined
  /** Corta lo vivo de la task de `scope`. */
  release(scope: Record<string, unknown>, reason: string): unknown
}

/** La task de un webhook: un issue, y el PR del evento si trae uno. */
interface TaskRef {
  owner: string
  repo: string
  number: number
  pr?: number
  /** La task es el PR mismo (no cierra ningún issue): ver `pullRequestsWithoutIssue`. */
  pullRequestOnly?: boolean
}

/** Un comentario humano que el `when` del intake descartó (la task trabada): queda en el journal de
 *  la task con el motivo, y se vuelve a publicar al destrabarla (ver `replayHeld`). */
const COMMENT_HELD = 'issue_comment.held'
const CHILD_CLOSED = 'issue.child_closed'

/** Por qué `payload` no cumple `when` (las filas que dan false, con lo que vino), o `undefined`. */
function unmet(when: Condition[], payload: unknown): string | undefined {
  if (Condition.evaluateAll(when, payload)) return undefined
  return when
    .filter((condition) => !condition.evaluate(payload))
    .map((condition) => condition.describe(payload))
    .join('; ')
}
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

/** Si con `label` puesto, la task de `payload` no habría cumplido `when`: el label la dejaba afuera. */
function excludedBy(when: Condition[], payload: Record<string, unknown>, label: string): boolean {
  const item = (payload.item ?? {}) as { labels?: unknown }
  const labels = Array.isArray(item.labels) ? item.labels : []
  const withLabel = { ...payload, item: { ...item, labels: [...labels, label] } }
  return unmet(when, withLabel) !== undefined
}

/**
 * `resolve_task`: el intake entero en un paso, para TODOS los proyectos. De un webhook crudo de
 * GitHub (`github.<evento>`) decide de qué proyecto es —el board del item, el catálogo de repos,
 * la card del issue y el `when` del intake— y, por cada uno, encuentra la task (`locate`), la lee de GitHub
 * —la card de ese board, el issue, sus blockers, el timeline del issue y del PR, el CI— y publica
 * el evento de la task con el payload que ven los agentes (y su `message`) y el scope
 * `{projectId, repo, issue}`: desde ahí sólo lo ve la fuente de ese proyecto.
 *
 * No publica nada para un repo que ningún catálogo declara, ni para un issue que no está en el
 * board de ningún proyecto (es de otro engine: el de producción comparte los repos).
 */
export class ResolveTaskAction extends Action<typeof Input, Resolved> {
  readonly description = 'Resuelve la task de un webhook de GitHub y publica su evento'
  readonly input = Input
  override readonly sideEffects = 'none' as const
  /** Lo que `notifySiblingConflicts` ya avisó: un webhook repetido no vuelve a relanzar a nadie. */
  private readonly announced = new Announced()

  constructor(
    private readonly projects: () => ResolveTaskProject[],
    private readonly reader: GithubTaskReader,
    /** Para las respuestas de un hilo de Slack (`slack.message`); sin esto se saltan. */
    private readonly slack?: SlackLocateDeps,
    /** Los comentarios que el runner publicó a nombre de alguien: no se re-publican al destrabar. */
    private readonly userComments?: { has(commentId: number): boolean },
    /** Las tasks tomadas en local: sin esto, el intake no conoce el concepto. */
    private readonly localClaims?: LocalClaimPort,
    /** Cuándo arrancó la última corrida cerrada de una task (`o/r#n`): sin esto, el evento no trae
     *  `task.news`. */
    private readonly lastRunAt?: (ref: string) => string | undefined,
  ) {
    super({ id: 'resolve_task' })
  }

  async execute(input: z.infer<typeof Input>, ctx: PipelineExecutionContext): Promise<Resolved> {
    // Acá y no con `.refine` en el schema: `Action.bind` (el `with` de la config) hace `.pick()`,
    // que no acepta un schema con refinamientos.
    if (input.notifyBlockersRefined && !input.refinedStatuses) {
      throw new Error('resolve_task: `notifyBlockersRefined` necesita `refinedStatuses`')
    }
    // Un proyecto de una instalación sólo ve los webhooks de esa instalación.
    const mounted = this.projects()
    if (mounted.length === 0) return { skipped: 'no hay proyectos montados' }
    const installation = installationOf(ctx.event.payload)
    const projects = mounted.filter(
      (project) => project.installationId === undefined || project.installationId === installation,
    )
    if (projects.length === 0) {
      return {
        skipped: `ningún proyecto es de la instalación ${installation ?? '(sin installation)'}`,
      }
    }
    // Slack se lee una vez, aunque haya varios proyectos: dice de qué repo y PR es el hilo.
    let slackLocation: Location | undefined
    if (ctx.event.type.startsWith('slack.')) {
      if (!this.slack) return { skipped: 'Slack no está configurado para el intake' }
      slackLocation = await locateSlack(
        (ctx.event.payload ?? {}) as Record<string, unknown>,
        this.slack,
      )
      if ('skip' in slackLocation) return { skipped: slackLocation.skip }
    }
    // Un item del board se lee una vez aunque haya varios proyectos (por identidad: cada lector
    // lee con la suya).
    const cached = new Map<GithubTaskReader, GithubTaskReader>()
    const readerOf = (project: ResolveTaskProject) => {
      const base = project.reader ?? this.reader
      let reader = cached.get(base)
      if (!reader) {
        reader = base.withItemCache()
        cached.set(base, reader)
      }
      return project.stacking ? reader.withStacking() : reader
    }
    const results = await Promise.all(
      projects.map((project) =>
        new ProjectResolver(
          project,
          readerOf(project),
          this.userComments,
          this.announced,
          this.localClaims,
          input.refinedStatuses,
          this.lastRunAt,
        ).resolve(input, ctx, slackLocation),
      ),
    )
    const emitted = results.flatMap((result) => ('emitted' in result ? result.emitted : []))
    if (emitted.length > 0) return { emitted }
    return {
      skipped: results
        .map((result, i) => `${projects[i]?.id}: ${'skipped' in result ? result.skipped : ''}`)
        .join(' · '),
    }
  }
}

/** Lo que `resolve_task` hace para UN proyecto. */
class ProjectResolver {
  private readonly intake: IntakeBoard

  constructor(
    private readonly project: ResolveTaskProject,
    private readonly reader: GithubTaskReader,
    private readonly userComments?: { has(commentId: number): boolean },
    private readonly announced: SiblingPort['announced'] = new Announced(),
    private readonly localClaims?: LocalClaimPort,
    /** `refinedStatuses` del intake: sin esto, el evento no trae `item.blockersRefined`. */
    private readonly refinedStatuses?: string[],
    private readonly lastRunAt?: (ref: string) => string | undefined,
  ) {
    this.intake = project.intake ?? new ProjectsV2Intake(reader, project.board)
  }

  async resolve(
    input: z.infer<typeof Input>,
    ctx: PipelineExecutionContext,
    located?: Location,
  ): Promise<Resolved> {
    const raw = (ctx.event.payload ?? {}) as Record<string, unknown>
    const type = ctx.event.type.replace(/^github\./, '')
    const when = (input.when ?? []).map((row) => new Condition(row))
    const fromRaw = this.fromRawWebhook(input, raw, ctx, when)
    if (fromRaw) return fromRaw

    const location = located ?? (this.project.locate ?? locate)(type, raw)
    const notified = this.notifyInstead(input, location, ctx, when)
    if (notified) return notified
    if ('skip' in location) return { skipped: location.skip }
    const prOnly = input.pullRequestsWithoutIssue?.map((row) => new Condition(row))
    const task =
      'item' in location
        ? await this.itemTask(location.item)
        : await this.issueTask(location, (prOnly?.length ?? 0) > 0)
    if ('skipped' in task) return task
    const rows = task.pullRequestOnly ? [...when, ...(prOnly ?? [])] : when
    const published = await this.publish(ctx, task, location, {
      when: rows,
      ...(input.answerUnblocks ? { answerUnblocks: input.answerUnblocks } : {}),
    })
    return 'skip' in published
      ? { skipped: published.skip }
      : { emitted: [String(published.scope?.issue)] }
  }

  /** Los avisos que salen del webhook crudo (un merge, un cierre) y no de la task que ubica: a quién
   *  destraba, a la épica, a los hermanos en conflicto, a los PRDs que deja viejos. */
  private fromRawWebhook(
    input: z.infer<typeof Input>,
    raw: Record<string, unknown>,
    ctx: PipelineExecutionContext,
    when: Condition[],
  ): Promise<Resolved> | undefined {
    if (input.unblockDependents) return this.unblocked(raw, ctx, when)
    if (input.notifyParent) return this.childClosed(raw, ctx, when)
    if (input.notifySiblingConflicts) {
      const scope = input.notifySiblingConflicts === 'board' ? 'board' : 'epic'
      return this.siblingConflicts(raw, ctx, when, scope)
    }
    if (input.notifyRelatedMerged) {
      return this.relatedMerged(raw, ctx, when, input.notifyRelatedMerged)
    }
    return undefined
  }

  /** Lo que el intake publica en vez del evento de la task: el aviso a los dependientes de un
   *  prerrequisito refinado, o lo que un hijo le avisa a su épica. */
  private notifyInstead(
    input: z.infer<typeof Input>,
    location: Location,
    ctx: PipelineExecutionContext,
    when: Condition[],
  ): Promise<Resolved> | undefined {
    if (input.notifyBlockersRefined && this.refinedStatuses) {
      return this.refinedDependents(location, ctx, when, this.refinedStatuses)
    }
    return this.toParent(input, location, ctx, when)
  }

  /** Lo que un hijo le avisa a su épica (`notifyParentOfStatus`, `notifyParentOfLabels`), si el
   *  intake lo pide en vez del evento de la task. */
  private toParent(
    input: z.infer<typeof Input>,
    location: Location,
    ctx: PipelineExecutionContext,
    when: Condition[],
  ): Promise<Resolved> | undefined {
    const child = (at: ChildLocation) =>
      'item' in at ? this.itemTask(at.item) : this.issueTask(at)
    const port = this.parentPort(when)
    if (input.notifyParentOfStatus) {
      return statusToParent(port, ctx, location, child, input.childPrdOn)
    }
    if (input.notifyParentOfLabels) {
      return labelToParent(port, ctx, location, child, input.notifyParentOfLabels)
    }
    return undefined
  }

  /** El issue detrás de un item, si el item es del board de este proyecto. */
  private async itemTask(itemId: string): Promise<TaskRef | { skipped: string }> {
    const found = await this.intake.issueOfItem(itemId)
    if ('skipped' in found) return found
    // Un Project suma issues de cualquier repo (uno público de otra cuenta también): como en
    // `issueTask`, sólo es task un issue de un repo del catálogo.
    const { owner, repo } = found.issue
    if (!this.inCatalog(owner, repo)) {
      return { skipped: `${owner}/${repo} no es del catálogo de ${this.project.id}` }
    }
    return found.issue
  }

  private async issueTask(
    location: {
      owner: string
      repo: string
      number?: number
      pr?: number
      inspect?: number
    },
    /** Un PR sin issue puede ser su propia task (`pullRequestsWithoutIssue`). */
    pullRequestOnly = false,
  ): Promise<TaskRef | { skipped: string }> {
    const { owner, repo } = location
    // Antes de leer nada: un repo que el catálogo no declara no es de este proyecto.
    if (!this.inCatalog(owner, repo)) {
      return { skipped: `${owner}/${repo} no es del catálogo de ${this.project.id}` }
    }
    const pr = location.pr !== undefined ? { pr: location.pr } : {}
    if (location.number !== undefined) return { owner, repo, number: location.number, ...pr }
    if (location.inspect === undefined) return { skipped: 'el webhook no dice de qué issue es' }
    // El issue de un PR lo dice GitHub (lo que el PR cierra), no el nombre de su rama. Puede ser de
    // otro repo: vale el primero que sea de este proyecto.
    const closing = (await this.reader.closingIssues(owner, repo, location.inspect)).find((issue) =>
      this.inCatalog(issue.owner, issue.repo),
    )
    if (closing) return { ...closing, ...pr }
    // Un PR sin issue no es una task —su número no resuelve como `Issue`—, salvo que el proyecto
    // lo pida para este evento: entonces la task es el PR mismo, y `publish` filtra el evento.
    if (pullRequestOnly && location.pr !== undefined) {
      return { owner, repo, number: location.pr, pr: location.pr, pullRequestOnly: true }
    }
    return { skipped: `PR #${location.inspect} no cierra ningún issue` }
  }

  private inCatalog(owner: string, repo: string): boolean {
    return this.project.repos.some((full) => same(full, `${owner}/${repo}`))
  }

  /**
   * Lee la task y publica su evento. No publica nada —y dice por qué— si no tiene card en el
   * board del proyecto, si no cumple el `when` del intake, o, con `onlyIfUnblocked`, si le queda
   * algún blocker abierto (sin contar `closedBlocker`).
   */
  private async publish(
    ctx: PipelineExecutionContext,
    task: TaskRef,
    fields: EventFields,
    options: {
      closedBlocker?: string
      onlyIfUnblocked?: boolean
      /** El prerrequisito que acaba de llegar a una columna refinada (`issue.blockers_refined`). */
      refinedBlocker?: TaskRef
      /** No publica si algún prerrequisito abierto sigue sin refinar. */
      onlyIfBlockersRefined?: boolean
      when?: Condition[]
      /** `answerUnblocks` del input: el label de la task trabada que una respuesta destraba. */
      answerUnblocks?: string
    } = {},
  ): Promise<DomainEvent<unknown> | { skip: string }> {
    const ref = `${task.owner}/${task.repo}#${task.number}`
    if (task.pullRequestOnly) return this.publishPullRequest(ctx, task, fields, options.when ?? [])
    const card = await this.intake.cardOf(task)
    if (!card) return { skip: `${ref} no está en el board de ${this.project.id}` }
    const branches = new TaskBranches(this.reader, this.project.branchPrefix)
    const known = await branches.known(task)
    const context = await this.reader.context(task)
    const stack = await taskStack(
      this.reader,
      this.project.stacking?.label,
      task,
      context,
      options.closedBlocker,
    )
    const refined = await this.blockersRefinedOf(task, context.blockers, options)
    if ('skip' in refined) return refined
    const build = (branch: string, own: Partial<EventFields> = {}) =>
      taskPayload({
        ...task,
        ...fields,
        ...own,
        ...context,
        ...(stack ? { stack } : {}),
        ...(refined.value !== undefined ? { blockersRefined: refined.value } : {}),
        ...this.lastRunOf(ref),
        card,
        ...(options.closedBlocker ? { closedBlocker: options.closedBlocker } : {}),
        projectId: this.project.id,
        branch,
        repos: this.project.reposText,
        ...(this.project.repoPrompts ? { repoPrompts: this.project.repoPrompts } : {}),
      })
    const draft = build(known ?? '')
    const failed = unmet(options.when ?? [], draft.payload)
    if (failed) {
      const answer = await this.answerOf(task, fields, draft.payload, options.answerUnblocks)
      if (answer) {
        const answered = build(known ?? '', { emit: 'issue.answered', extra: answer })
        return this.emitTask(ctx, answered)
      }
      const skip = `${ref} no cumple el when del intake: ${failed}`
      await this.hold(ctx, fields, draft.scope, skip)
      this.releaseClaimed(draft.type, fields, draft.scope)
      return { skip }
    }
    // Recién acá, con la task ya confirmada de este runner: proponer un nombre puede costar un modelo.
    const built = build(
      known ?? (await branches.propose(task, { ...context.issue, type: card.type }, ctx)),
    )
    if (options.onlyIfUnblocked && built.blocked) return { skip: `${ref} sigue bloqueada` }
    // Apilada y con PR: ya se construyó sobre el prerrequisito, el merge no la destraba (si estaba
    // apilada sobre su rama, le llega `issue.base_merged`). Sin PR, todavía esperaba: sí.
    if (options.onlyIfUnblocked && stack && context.openPr) {
      return { skip: `${ref} ya se construyó sobre sus prerrequisitos` }
    }
    const event = await this.emitTask(ctx, built)
    if (built.type === 'issue.unlabeled') {
      await this.replayHeld(ctx, task, fields, options.when ?? [], built.payload)
    }
    return event
  }

  /** Publica el evento armado de una task, con su mensaje. */
  private async emitTask(
    ctx: PipelineExecutionContext,
    built: ReturnType<typeof taskPayload>,
  ): Promise<DomainEvent<unknown>> {
    const payload = { ...built.payload, message: eventMessage(built.type, built.payload) }
    const event = deriveEvent(ctx.event, built.type, payload, {
      scope: built.scope,
      ...(ctx.execution ? { executionId: ctx.execution.id } : {}),
    })
    await ctx.bus.publish(event)
    return event
  }

  /**
   * Si el comentario es la respuesta que destraba la task (`answerUnblocks`): de una persona, no
   * repuesto, sobre una task con ese label, y con permiso de escritura en el repo —preguntado a
   * GitHub ahora; vale sólo para este evento—. Devuelve los campos propios de `issue.answered`.
   */
  private async answerOf(
    task: TaskRef,
    fields: EventFields,
    payload: Record<string, unknown>,
    label: string | undefined,
  ): Promise<Record<string, unknown> | undefined> {
    const { comment } = fields
    if (!label || !comment || fields.extra.replayed === true) return undefined
    if (!isHumanComment(comment.body, comment.author)) return undefined
    const labels = (payload.item as { labels?: unknown } | undefined)?.labels
    if (!Array.isArray(labels) || !labels.includes(label)) return undefined
    if (!(await this.reader.canWrite(task.owner, task.repo, comment.author))) return undefined
    return { label }
  }

  /**
   * La task acaba de recibir el label de "tomada en local" y por eso el `when` del intake la deja
   * afuera: lo que el runner tenía vivo en ella (la ejecución que corre, una pausa que vencería
   * por su `timeout` y movería la card, las corridas en cola) se corta, sin aplicar salidas. Lo
   * que llega después ya no pasa el intake; al sacar el label, la task vuelve como cualquier otra.
   */
  private releaseClaimed(
    type: string,
    fields: EventFields,
    scope: Record<string, unknown> | undefined,
  ): void {
    const label = this.localClaims?.label
    if (!label || !scope || type !== 'issue.labeled' || fields.extra.label !== label) return
    this.localClaims?.release(scope, `la tomó una sesión local (label ${label})`)
  }

  /**
   * Un comentario de una persona que el `when` del intake descarta no se pierde callado: queda
   * como `issue_comment.held` en el journal de la task (ninguna pipeline lo escucha), con el motivo.
   */
  private async hold(
    ctx: PipelineExecutionContext,
    fields: EventFields,
    scope: Record<string, unknown> | undefined,
    reason: string,
  ): Promise<void> {
    const comment = fields.comment
    if (!comment || !isHumanComment(comment.body, comment.author)) return
    await ctx.bus.publish(
      deriveEvent(
        ctx.event,
        COMMENT_HELD,
        {
          author: comment.author,
          commentId: comment.id,
          body: comment.body,
          reason,
          message: `El comentario de @${comment.author} queda retenido: ${reason}. Se vuelve a publicar cuando la tarea se destrabe.`,
        },
        {
          ...(scope ? { scope } : {}),
          ...(ctx.execution ? { executionId: ctx.execution.id } : {}),
        },
      ),
    )
  }

  /**
   * La task acaba de perder un label que la dejaba fuera del intake (el `blocked`): lo que una
   * persona comentó mientras tanto no lo vio nadie (ia-flow#331). Se publica ahora, en orden, como
   * cualquier `issue_comment` —con `replayed: true`—, para que lo atienda la pipeline que toque.
   */
  private async replayHeld(
    ctx: PipelineExecutionContext,
    task: TaskRef,
    fields: EventFields,
    when: Condition[],
    payload: Record<string, unknown>,
  ): Promise<void> {
    const label = fields.extra.label
    if (typeof label !== 'string' || !excludedBy(when, payload, label)) return
    // La sesión local que la tuvo tomada ya leyó y atendió lo que se comentó mientras tanto.
    if (label === this.localClaims?.label) return
    const since = await this.reader.labeledAt(task.owner, task.repo, task.number, label)
    if (!since) return
    const context = await this.reader.context(task)
    const sources = [
      { comments: context.issueComments },
      ...(context.openPr
        ? [{ comments: context.prComments ?? [], pr: context.openPr.number }]
        : []),
    ]
    const held = heldComments(sources, since, (id) => this.userComments?.has(id) ?? false)
    for (const comment of held) {
      await this.publish(
        ctx,
        {
          owner: task.owner,
          repo: task.repo,
          number: task.number,
          ...(comment.pr ? { pr: comment.pr } : {}),
        },
        {
          emit: 'issue_comment',
          extra: { action: 'created', replayed: true },
          comment: { body: comment.body, author: comment.author, id: comment.id },
        },
        { when },
      )
    }
  }

  /**
   * El evento de una task que es sólo un PR: sin card (ni status, ni marca en el board) y con la
   * rama del PR —no se propone ni se vincula ninguna—. Publica sólo si el evento cumple `when`
   * (el del intake más `pullRequestsWithoutIssue`) y el PR sigue abierto.
   */
  private async publishPullRequest(
    ctx: PipelineExecutionContext,
    task: TaskRef,
    fields: EventFields,
    when: Condition[],
  ): Promise<DomainEvent<unknown> | { skip: string }> {
    const ref = `${task.owner}/${task.repo}#${task.number}`
    const context = await this.reader.context(task)
    if (!context.openPr) return { skip: `el PR ${ref} no está abierto` }
    const built = taskPayload({
      ...task,
      ...fields,
      ...context,
      card: { itemId: '', type: 'technical' },
      projectId: this.project.id,
      branch: context.openPr.headRef,
      repos: this.project.reposText,
      ...(this.project.repoPrompts ? { repoPrompts: this.project.repoPrompts } : {}),
    })
    const failed = unmet(when, built.payload)
    if (failed) return { skip: `${ref} (un PR sin issue) no cumple el when del intake: ${failed}` }
    const payload = { ...built.payload, message: eventMessage(built.type, built.payload) }
    const event = deriveEvent(ctx.event, built.type, payload, {
      scope: built.scope,
      ...(ctx.execution ? { executionId: ctx.execution.id } : {}),
    })
    await ctx.bus.publish(event)
    return event
  }

  /** `lastRunAt` de la task, si ya corrió alguna vez (de ahí sale `task.news`). */
  private lastRunOf(ref: string): { lastRunAt?: string } {
    const lastRunAt = this.lastRunAt?.(ref)
    return lastRunAt ? { lastRunAt } : {}
  }

  /** `item.blockersRefined` de la task —sólo con `refinedStatuses`: si no, ni una lectura de más—, o
   *  por qué no publicar si `onlyIfBlockersRefined` y todavía espera a alguno. */
  private async blockersRefinedOf(
    task: TaskRef,
    blockers: Array<{ state: string; html_url: string }>,
    options: { closedBlocker?: string; refinedBlocker?: TaskRef; onlyIfBlockersRefined?: boolean },
  ): Promise<{ value?: boolean } | { skip: string }> {
    if (!this.refinedStatuses) return {}
    const result = await this.readBlockersRefined(task, blockers, options)
    if (options.onlyIfBlockersRefined && !result.refined) {
      const ref = `${task.owner}/${task.repo}#${task.number}`
      return { skip: `${ref} todavía espera que se refinen ${result.waiting.join(', ')}` }
    }
    return { value: result.refined }
  }

  private readBlockersRefined(
    task: TaskRef,
    blockers: Array<{ state: string; html_url: string }>,
    options: { closedBlocker?: string; refinedBlocker?: TaskRef },
  ) {
    const refinedStatuses = this.refinedStatuses ?? []
    const open = blockers
      .filter((b) => b.state === 'open' && b.html_url !== options.closedBlocker)
      .map((b) => b.html_url)
    return blockersRefined(
      {
        statusOf: async (blocker) => (await this.intake.cardOf(blocker))?.status,
        dependents: async (of) =>
          issueRefs(await this.reader.dependents(of.owner, of.repo, of.number), this.project.repos),
      },
      task,
      open,
      refinedStatuses,
      options.refinedBlocker,
    )
  }

  /** `issue.blockers_refined` a las tasks que bloquea el issue que llegó a una columna refinada. */
  private refinedDependents(
    location: Location,
    ctx: PipelineExecutionContext,
    when: Condition[],
    refined: string[],
  ): Promise<Resolved> {
    return notifyBlockersRefined(
      {
        dependents: async (blocker) =>
          issueRefs(
            await this.reader.dependents(blocker.owner, blocker.repo, blocker.number),
            this.project.repos,
          ),
        publish: (ctx, task, fields, options) =>
          this.publish(ctx, task, fields, { ...options, when }),
      },
      ctx,
      location,
      (at) => ('item' in at ? this.itemTask(at.item) : this.issueTask(at)),
      refined,
    )
  }

  /** `issue.unblocked` / `issue.base_merged` a las tasks que el issue del PR mergeado bloqueaba. */
  private async unblocked(
    raw: Record<string, unknown>,
    ctx: PipelineExecutionContext,
    when: Condition[],
  ): Promise<Resolved> {
    const merged = mergedPullRequest(raw)
    if ('skip' in merged) return { skipped: merged.skip }
    const { reader } = this
    return notifyDependents(
      {
        closingIssues: async (pr) =>
          (await reader.closingIssues(pr.owner, pr.repo, pr.pr)).filter((issue) =>
            this.inCatalog(issue.owner, issue.repo),
          ),
        dependents: async (blocker) =>
          issueRefs(
            await reader.dependents(blocker.owner, blocker.repo, blocker.number),
            this.project.repos,
          ),
        // Sólo un proyecto con `stacking` apila PRs: sin él, ni una lectura de más.
        ...(this.project.stacking
          ? { stackedOn: (pr: MergedPr, dependent: TaskRef) => stackedOn(reader, pr, dependent) }
          : {}),
        publish: (ctx, task, fields, options) =>
          this.publish(ctx, task, fields, { ...options, when }),
      },
      ctx,
      merged,
    )
  }

  /** `issue.related_merged` a las tasks cuyo PRD toca lo que cambió el PR mergeado. */
  private async relatedMerged(
    raw: Record<string, unknown>,
    ctx: PipelineExecutionContext,
    when: Condition[],
    statuses: string[],
  ): Promise<Resolved> {
    const merged = mergedPullRequest(raw)
    if ('skip' in merged) return { skipped: merged.skip }
    const { cards } = this.project
    if (!cards) return { skipped: `el board de ${this.project.id} no lista sus cards` }
    if (!this.inCatalog(merged.owner, merged.repo)) {
      return { skipped: `${merged.owner}/${merged.repo} no es del catálogo de ${this.project.id}` }
    }
    const { reader } = this
    return notifyRelatedMerged(
      {
        cards,
        pullFiles: (pr) => reader.pullFiles(pr.owner, pr.repo, pr.pr),
        closingIssues: (pr) => reader.closingIssues(pr.owner, pr.repo, pr.pr),
        issueBody: (task) => reader.issueBody(task.owner, task.repo, task.number),
        publish: (ctx, task, fields) => this.publish(ctx, task, fields, { when }),
      },
      ctx,
      merged,
      statuses,
    )
  }

  /** `issue.child_closed` sobre el padre del issue recién cerrado. */
  private async childClosed(
    raw: Record<string, unknown>,
    ctx: PipelineExecutionContext,
    when: Condition[],
  ): Promise<Resolved> {
    const closed = closedIssue(raw)
    if ('skip' in closed) return { skipped: closed.skip }
    return notifyParent(this.parentPort(when), ctx, closed, CHILD_CLOSED, async () => ({
      stateReason: closed.stateReason,
      builtDependents: await this.builtDependents(closed),
    }))
  }

  /**
   * Los issues que `child` bloquea y que ya tienen PR abierto (`o/r#n`): lo construido sobre lo que
   * acaba de cerrar. Sin ninguno, y con el hijo completado, el checkpoint de la épica no tiene nada
   * que juzgar —liberar a los siguientes y publicar el orden de merge son acciones—: la config puede
   * saltear al custodio (`builtDependents` vacío).
   */
  private async builtDependents(child: TaskRef): Promise<string[]> {
    const dependents = issueRefs(
      await this.reader.dependents(child.owner, child.repo, child.number),
      this.project.repos,
    )
    const built: string[] = []
    for (const dependent of dependents) {
      const pr = await this.reader.openPullOf(dependent.owner, dependent.repo, dependent.number)
      if (pr !== undefined) built.push(`${dependent.owner}/${dependent.repo}#${dependent.number}`)
    }
    return built
  }

  /** `issue.pr_conflict` sobre los hermanos que el merge de este PR dejó en conflicto. */
  private async siblingConflicts(
    raw: Record<string, unknown>,
    ctx: PipelineExecutionContext,
    when: Condition[],
    scope: ConflictScope,
  ): Promise<Resolved> {
    const merged = mergedPullRequest(raw)
    if ('skip' in merged) return { skipped: merged.skip }
    if (!this.inCatalog(merged.owner, merged.repo)) {
      return { skipped: `${merged.owner}/${merged.repo} no es del catálogo de ${this.project.id}` }
    }
    // La branch en la que entró: un hermano apilado sobre otra no recibió este merge.
    const { base } = await this.reader.mergeability(merged.owner, merged.repo, merged.pr)
    return notifySiblingConflicts(
      this.siblingPort(when, merged),
      ctx,
      { ...merged, ...(base ? { base } : {}) },
      scope,
    )
  }

  /** Lo que `notifySiblingConflicts` necesita de esta acción. */
  private siblingPort(when: Condition[], merged: MergedPr): SiblingPort {
    const { reader } = this
    return {
      ...(this.project.stacking
        ? {
            stackedOnMerged: async (sibling: TaskRef) =>
              (await stackedOn(reader, merged, sibling)) !== undefined,
          }
        : {}),
      closingIssues: async (owner, repo, pr) =>
        (await reader.closingIssues(owner, repo, pr)).filter((issue) =>
          this.inCatalog(issue.owner, issue.repo),
        ),
      parentOf: (owner, repo, number) => reader.parentOf(owner, repo, number),
      openChildren: async (parent) =>
        issueRefs(
          await reader.subIssues(parent.owner, parent.repo, parent.number),
          this.project.repos,
        ),
      ...(this.project.cards ? { boardTasks: boardTasksWithPr(this.project.cards) } : {}),
      openPullOf: (task) => reader.openPullOf(task.owner, task.repo, task.number),
      mergeability: (owner, repo, pr) => reader.mergeability(owner, repo, pr),
      publish: (ctx, task, fields) => this.publish(ctx, task, fields, { when }),
      announced: this.announced,
    }
  }

  /** Lo que `notifyParent` necesita de esta acción. */
  private parentPort(when: Condition[]): ParentPort {
    return {
      projectId: this.project.id,
      parentOf: (owner, repo, number) => this.reader.parentOf(owner, repo, number),
      inCatalog: (owner, repo) => this.inCatalog(owner, repo),
      childText: (child) => this.reader.issueText(child.owner, child.repo, child.number),
      publish: (ctx, task, fields) => this.publish(ctx, task, fields, { when }),
    }
  }
}
