/**
 * La bandeja: las cards de cada board cruzadas con lo que el runner sabe de su task (la ejecución
 * viva, la última cerrada, si espera turno, el último evento), clasificadas por `classify`. También
 * el detalle de una tarea (sus ejecuciones, eventos y traza), el "¿por qué corrió / no corrió?" y
 * el resto del board (lo que la bandeja no muestra).
 */

import type {
  BoardRest,
  BoardRestItem,
  ExecutionSummary,
  ExplainResult,
  Inbox,
  InboxItem,
  InboxProject,
  RepoIssues,
  RunnerCapacity,
  TaskDetail,
  TaskFact,
  TaskFacts,
  Tasks,
} from '@ia-flow/shared'
import { type ActivityPort, type ExplainPort, taskOfKey } from './ActivityPort.js'
import { type BoardMeta, type BoardSpec, inProject, projectUrl } from './BoardReader.js'
import { blockersWait } from './blockersWait.js'
import { type ClosedCard, newestClosed } from './ClosedCards.js'
import { relationsOf } from './cardPeople.js'
import {
  anytimeActions,
  type BoardCard,
  type Classification,
  classify,
  type TaskActivity,
} from './classify.js'
import { feedOf, pipelineOf } from './feed.js'
import type { InboxSettings } from './InboxSection.js'
import { prioritize } from './prioritize.js'
import { type RepoIssuesRead, withoutCards } from './RepoIssuesReader.js'
import type { TaskActionDefs } from './TaskActionDef.js'
import { availableTaskActions } from './TaskActionRunner.js'
import { buildTaskFacts, unlocksOf } from './taskFacts.js'

export interface InboxServiceOptions {
  /** Los proyectos y su board, como están ahora (se lee en cada pedido). */
  projects: () => BoardSpec[]
  board: {
    /** Todas las cards abiertas del board. */
    cards(spec: BoardSpec): Promise<BoardCard[]>
    /** Los links y columnas del Project. Sin esto, el link del Project sin la vista de tablero. */
    meta?(spec: BoardSpec): Promise<BoardMeta>
    /** Las cards cerradas, las más recientes primero. Sin esto, `rest` no trae `closed`. */
    closed?(spec: BoardSpec): Promise<ClosedCard[]>
  }
  activity: ActivityPort
  /** Los issues abiertos de un repo del catálogo (`RepoIssuesReader`). Sin esto, no hay
   *  `repoIssues`. */
  repoIssues?: { issues(repo: string): Promise<RepoIssuesRead> }
  /** Las claves de ejecución con una corrida esperando turno (`ExecutionStore.waitingKeys`). */
  waitingKeys: () => string[]
  explain: ExplainPort
  settings: InboxSettings
  /** Las `taskActions` de cada proyecto (`project.yaml`): las que declara mandan sobre las que
   *  trae `classify`. Sin esto, sólo las del runner. */
  taskActions?: (projectId: string) => TaskActionDefs
  /** Cuánto tiene el runner para correr (`GET /api/tasks` y `pipeline` de la bandeja). Sin esto,
   *  todo en cero en las tareas y la bandeja sin `pipeline`. */
  capacity?: () => RunnerCapacity
  now?: () => Date
  /** Cuánto vale la bandeja (y los hechos de las tareas) ya armada: entre cambios, los pedidos
   *  repetidos (la web y el menubar con varios abiertos) no la recalculan. Quien la monta llama
   *  `invalidate` cuando algo cambia. Sin esto (0), se arma en cada pedido. */
  cacheMs?: number
  /** Le suma a las ejecuciones su último paso y cada uno de sus agentes (lee la traza). A las vivas
   *  siempre; a las demás, a las que `withAgents` elige. Sin esto, sólo `agent_id`. */
  liveness?: <T extends ExecutionSummary>(
    executions: T[],
    withAgents?: (execution: T, index: number) => boolean,
  ) => T[]
}

const TRACE_LIMIT = 200
const EVENTS_LIMIT = 30

/** Lo último que dijo el agente: el motivo de su fallo, o —en una salida que no falla, como una
 *  duda o una pieza que falta— lo que resumió al cerrar. */
function agentSaid(found: Classification, activity: TaskActivity): string | undefined {
  const closed = activity.lastClosed
  if (found.group === 'need' || found.group === 'fail') {
    if (closed?.failure) return closed.failure.message
    if (found.kind === 'doubt' || found.kind === 'prerequisite') return closed?.summary
  }
  return undefined
}

/** Las respuestas que el agente declaró para su pregunta: sólo mientras la card la espera. */
function agentOptions(found: Classification, activity: TaskActivity): string[] | undefined {
  if (found.kind !== 'doubt' && found.kind !== 'prerequisite') return undefined
  return activity.lastClosed?.options
}

interface ActivityContext {
  live: Map<string, ExecutionSummary>
  waiting: Set<string>
  closed?: Map<string, ExecutionSummary>
  lastEvents?: Map<string, string>
}

export class InboxService {
  /** Lo ya armado, por vista y proyecto (`inbox:*`, `tasks:p`). La promesa: dos pedidos juntos
   *  comparten el mismo armado. */
  private readonly built = new Map<string, { at: number; value: Promise<unknown> }>()
  /** `blockersWait` por card, mientras no cambien ni la card ni su último evento: `explain` puede
   *  consultar al clasificador (`whenText`), y la bandeja se arma en cada refresco. */
  private readonly blockersSeen = new Map<string, { key: string; waits: Promise<boolean> }>()

  constructor(private readonly options: InboxServiceOptions) {}

  /** Algo cambió (un evento despachado, una ejecución, las cards): lo próximo se arma de nuevo. */
  invalidate(): void {
    this.built.clear()
  }

  private cachedView<T>(
    view: string,
    projectId: string | undefined,
    build: () => Promise<T>,
  ): Promise<T> {
    const ttl = this.options.cacheMs ?? 0
    if (ttl <= 0) return build()
    const key = `${view}:${projectId ?? '*'}`
    const now = Date.now()
    const hit = this.built.get(key)
    if (hit && now - hit.at < ttl) return hit.value as Promise<T>
    const value = build()
    this.built.set(key, { at: now, value })
    // Un armado que falla no queda guardado: el próximo pedido lo intenta de nuevo.
    value.catch(() => {
      if (this.built.get(key)?.value === value) this.built.delete(key)
    })
    return value
  }

  private now(): Date {
    return this.options.now?.() ?? new Date()
  }

  private specs(projectId?: string): BoardSpec[] {
    return this.options.projects().filter((spec) => !projectId || spec.projectId === projectId)
  }

  /** Las cards del proyecto: las de su board que cumplen su `when` (`project.yaml`). */
  private async boardCards(projectId?: string): Promise<BoardCard[]> {
    const boards = await Promise.all(
      this.specs(projectId).map(async (spec) =>
        (await this.options.board.cards(spec)).filter((card) => inProject(spec, card)),
      ),
    )
    return boards.flat()
  }

  /** Las cards del board del proyecto —todas—: las que clasifica la bandeja, mueven las acciones y
   *  lee el asistente. */
  private async cards(projectId?: string): Promise<BoardCard[]> {
    return this.boardCards(projectId)
  }

  private async projects(projectId?: string): Promise<InboxProject[]> {
    return Promise.all(
      this.specs(projectId).map(async (spec) => {
        const meta = await this.options.board.meta?.(spec)
        const url = meta?.url ?? projectUrl(spec.board)
        return {
          id: spec.projectId,
          board: spec.board,
          url,
          board_url: meta?.boardUrl ?? url,
          ...(meta?.statuses.length ? { statuses: meta.statuses } : {}),
          ...(spec.repos?.length ? { repos: spec.repos } : {}),
        }
      }),
    )
  }

  /** Lo que la bandeja no muestra —las cards sin pendientes—, por columna
   *  en el orden del board; una columna que el board no declara, al final. */
  async rest(projectId?: string, options: { closed?: boolean } = {}): Promise<BoardRest> {
    const closed = options.closed ? await this.closedCards(projectId) : undefined
    const cards = await this.boardCards(projectId)
    const shown = new Set((await this.inbox(projectId)).items.map((item) => item.ref))
    const order: string[] = []
    for (const spec of this.specs(projectId)) {
      for (const status of (await this.options.board.meta?.(spec))?.statuses ?? []) {
        if (!order.includes(status)) order.push(status)
      }
    }
    const columns = new Map<string, BoardRestItem[]>()
    for (const card of cards) {
      if (shown.has(card.ref)) continue
      const status = card.status ?? 'Sin status'
      const items = columns.get(status) ?? []
      items.push({
        ref: card.ref,
        project_id: card.projectId,
        title: card.title,
        url: card.url,
        ...(card.status ? { status: card.status } : {}),
        labels: card.labels,
        updated_at: card.updatedAt,
        ...(card.pr ? { pr: card.pr } : {}),
      })
      columns.set(status, items)
    }
    const rank = (status: string) => {
      const at = order.indexOf(status)
      return at === -1 ? order.length : at
    }
    return {
      columns: [...columns.entries()]
        .sort(([a], [b]) => rank(a) - rank(b) || a.localeCompare(b))
        .map(([status, items]) => ({
          status,
          items: items.sort((a, b) => b.updated_at.localeCompare(a.updated_at)),
        })),
      ...(closed ? { closed } : {}),
    }
  }

  /** Las cards cerradas de los boards (de un proyecto o de todos), las más recientes primero. */
  private async closedCards(projectId?: string): Promise<BoardRestItem[]> {
    const read = this.options.board.closed
    if (!read) return []
    const all = (await Promise.all(this.specs(projectId).map((spec) => read(spec)))).flat()
    return newestClosed(all).map((card) => ({
      ref: card.ref,
      project_id: card.projectId,
      title: card.title,
      url: card.url,
      ...(card.status ? { status: card.status } : {}),
      labels: card.labels,
      updated_at: card.closedAt,
      closed_at: card.closedAt,
    }))
  }

  /** Por repo del catálogo de los proyectos, sus issues abiertos sin card en NINGÚN board del
   *  runner (cumpla o no el `when` de su proyecto), el más reciente primero. Un repo en el catálogo
   *  de dos proyectos va una vez, con el primero. Sin lector de repos, `undefined`. */
  async repoIssues(projectId?: string): Promise<RepoIssues | undefined> {
    const reader = this.options.repoIssues
    if (!reader) return undefined
    const catalog = new Map<string, { repo: string; projectId: string }>()
    for (const spec of this.specs(projectId)) {
      for (const repo of spec.repos ?? []) {
        const key = repo.toLowerCase()
        if (!catalog.has(key)) catalog.set(key, { repo, projectId: spec.projectId })
      }
    }
    if (catalog.size === 0) return { repos: [] }
    const [boards, reads] = await Promise.all([
      Promise.all(this.options.projects().map((spec) => this.options.board.cards(spec))),
      Promise.all([...catalog.values()].map(({ repo }) => reader.issues(repo))),
    ])
    const carded = new Set(boards.flat().map((card) => card.ref.toLowerCase()))
    return {
      repos: [...catalog.values()].map((entry, i) =>
        withoutCards(entry, reads[i] as RepoIssuesRead, carded),
      ),
    }
  }

  /** La card de una tarea, en el board que la tenga. */
  async card(ref: string): Promise<BoardCard | undefined> {
    return (await this.cards()).find((card) => card.ref === ref)
  }

  /** Lo que se lee de la actividad para varias cards, de una vez: las vivas, las que esperan turno
   *  y —si el puerto lo sabe en lote— la última cerrada y el último evento de cada una. La base
   *  del deploy vive en un disco de red: una consulta por card eran cientos por carga. */
  private context(refs: string[]): ActivityContext {
    const { activity } = this.options
    return {
      live: this.liveByTask(),
      waiting: this.waitingTasks(),
      ...(activity.lastClosedByTask ? { closed: activity.lastClosedByTask(refs) } : {}),
      ...(activity.lastEventAtByTask ? { lastEvents: activity.lastEventAtByTask(refs) } : {}),
    }
  }

  private activityOf(ref: string, context: ActivityContext): TaskActivity {
    const { activity } = this.options
    const { live, waiting } = context
    const lastClosed = context.closed
      ? context.closed.get(ref)
      : activity
          .executions({ taskRef: ref, statuses: ['done', 'failed', 'superseded'], limit: 1 })
          .at(0)
    const lastEventAt = context.lastEvents ? context.lastEvents.get(ref) : activity.lastEventAt(ref)
    const running = live.get(ref)
    return {
      waiting: waiting.has(ref),
      ...(running ? { live: running } : {}),
      ...(lastClosed ? { lastClosed } : {}),
      ...(lastEventAt ? { lastEventAt } : {}),
    }
  }

  /** `activityOf`, más si la columna de una card con blockers los espera (`blockersWait`). */
  private async activityFor(card: BoardCard, context: ActivityContext): Promise<TaskActivity> {
    const activity = this.activityOf(card.ref, context)
    if (card.blockedBy.length === 0) return activity
    const last = this.options.activity.lastDispatchedEvent(card.ref)
    const key = [card.updatedAt, card.status, card.blockedBy.join(','), last?.id].join('|')
    let seen = this.blockersSeen.get(card.ref)
    if (seen?.key !== key) {
      seen = { key, waits: blockersWait(card, this.options.activity, this.options.explain) }
      this.blockersSeen.set(card.ref, seen)
    }
    return { ...activity, blockersWait: await seen.waits }
  }

  private liveByTask(): Map<string, ExecutionSummary> {
    const live = new Map<string, ExecutionSummary>()
    const running = this.options.activity.executions({ statuses: ['running', 'paused'] })
    for (const execution of this.options.liveness?.(running) ?? running) {
      if (execution.task_ref && !live.has(execution.task_ref))
        live.set(execution.task_ref, execution)
    }
    return live
  }

  private waitingTasks(): Set<string> {
    const refs = this.options.waitingKeys().map((key) => taskOfKey(key).taskRef)
    return new Set(refs.filter((ref): ref is string => ref !== undefined))
  }

  /** Los hechos de una tarea: la raíz de las guardas de sus `taskActions` y de un dashboard. */
  private factsOf(card: BoardCard, activity: TaskActivity, unlocks: number): TaskFacts {
    return buildTaskFacts(card, activity, { unlocks, now: this.now() })
  }

  /** Cómo se ofrecen al cliente las acciones declaradas con estos ids. */
  private defsOf(projectId: string, ids: string[]) {
    const defs = this.options.taskActions?.(projectId) ?? {}
    return ids.map((id) => {
      const def = defs[id] as NonNullable<(typeof defs)[string]>
      return {
        id,
        label: def.label,
        ...(def.input?.comment ? { comment: def.input.comment } : {}),
        ...(def.confirm ? { confirm: def.confirm } : {}),
      }
    })
  }

  /** Lo que se ofrece: las acciones que declaró el proyecto mandan —su `available` decide— y las
   *  del runner (`classify`) siguen para las que no declaró. */
  private offered(card: BoardCard, activity: TaskActivity, found: Classification, unlocks: number) {
    const defs = this.options.taskActions?.(card.projectId) ?? {}
    // Sólo cuando la tarea necesita a una persona: lo que corre, lo que espera turno y lo que no
    // pide nada no ofrece acciones declaradas (un `retry` con el agente trabajando no tiene sentido).
    const needsPerson = found.group === 'need' || found.group === 'fail'
    const declared = needsPerson
      ? availableTaskActions(defs, this.factsOf(card, activity, unlocks))
      : []
    return {
      actions: [...found.actions.filter((id) => !(id in defs)), ...declared],
      defs: this.defsOf(card.projectId, declared),
    }
  }

  private toItem(
    card: BoardCard,
    activity: TaskActivity,
    found: Classification,
    unlocks: number,
  ): InboxItem {
    const execution = activity.live ?? activity.lastClosed
    const offered = this.offered(card, activity, found, unlocks)
    const options = agentOptions(found, activity)
    return {
      ref: card.ref,
      project_id: card.projectId,
      title: card.title,
      url: card.url,
      group: found.group,
      kind: found.kind,
      ...(card.status ? { status: card.status } : {}),
      labels: card.labels,
      ...(card.taskType ? { task_type: card.taskType } : {}),
      why: found.why,
      since: found.since,
      ...(card.pr ? { pr: card.pr } : {}),
      ...(execution ? { execution } : {}),
      ...(card.blockedBy.length > 0 ? { blocked_by: card.blockedBy } : {}),
      ...(card.epic ? { epic: card.epic } : {}),
      ...(agentSaid(found, activity) ? { agent_said: agentSaid(found, activity) } : {}),
      ...(options?.length ? { agent_options: options } : {}),
      actions: offered.actions,
      ...(offered.defs.length > 0 ? { action_defs: offered.defs } : {}),
    }
  }

  private classifyOptions() {
    return {
      settings: this.options.settings,
      now: this.now(),
    }
  }

  /** La bandeja; con `forLogin`, sólo las tareas de esa persona (`relationsOf`): las asignadas,
   *  las que abrió y las de un PR que le pidió review. */
  inbox(projectId?: string, forLogin?: string): Promise<Inbox> {
    const who = forLogin?.trim() || undefined
    const view = who ? `inbox@${who.toLowerCase()}` : 'inbox'
    return this.cachedView(view, projectId, () => this.buildInbox(projectId, who))
  }

  private async buildInbox(projectId?: string, who?: string): Promise<Inbox> {
    const all = await this.cards(projectId)
    const relations = who
      ? new Map(all.map((card) => [card.ref, relationsOf(card, who)]))
      : undefined
    const cards = relations ? all.filter((card) => relations.get(card.ref)?.length) : all
    const context = this.context(cards.map((card) => card.ref))
    const { live, waiting } = context
    // Lo que destraba una tarea se cuenta sobre todo el board, no sólo sobre las de la persona.
    const unlocks = unlocksOf(all)
    const items: InboxItem[] = []
    const activities = await Promise.all(cards.map((card) => this.activityFor(card, context)))
    for (const [index, card] of cards.entries()) {
      const activity = activities[index] as TaskActivity
      const found = classify(card, activity, this.classifyOptions())
      if (!found) continue
      const item = this.toItem(card, activity, found, unlocks.get(card.ref) ?? 0)
      const count = unlocks.get(card.ref)
      if (count) item.unlocks = count
      const mine = relations?.get(card.ref)
      if (mine) item.relations = mine
      items.push(item)
    }
    const capacity = this.options.capacity?.()
    const started = (ref: string) => live.has(ref) || waiting.has(ref)
    return {
      generated_at: this.now().toISOString(),
      projects: await this.projects(projectId),
      items: prioritize(items),
      ...(capacity ? { pipeline: pipelineOf(capacity) } : {}),
      feed: feedOf(cards, this.options.settings.statuses.todo, started),
      ...(who ? { for: who } : {}),
    }
  }

  /**
   * Los HECHOS de todas las cards abiertas, sin clasificar (`GET /api/tasks`): qué es una decisión,
   * en qué orden va y cómo se llama lo decide el dashboard de quien mira. Cada tarea trae qué
   * acciones del runner (`taskActions`) aplican ahora, sin más filtro que su `available`.
   */
  tasks(projectId?: string): Promise<Tasks> {
    return this.cachedView('tasks', projectId, () => this.buildTasks(projectId))
  }

  private async buildTasks(projectId?: string): Promise<Tasks> {
    const cards = await this.cards(projectId)
    const context = this.context(cards.map((card) => card.ref))
    const unlocks = unlocksOf(cards)
    const activities = await Promise.all(cards.map((card) => this.activityFor(card, context)))
    const tasks: TaskFact[] = cards.map((card, index) => {
      const activity = activities[index] as TaskActivity
      const facts = this.factsOf(card, activity, unlocks.get(card.ref) ?? 0)
      const defs = this.options.taskActions?.(card.projectId) ?? {}
      const ids = availableTaskActions(defs, facts)
      // Transitorio: un proyecto que todavía no declara sus `taskActions` sigue ofreciendo las que
      // el runner traía (las de `classify`), para que un cliente nuevo no se quede sin botones.
      const builtin = (
        classify(card, activity, this.classifyOptions())?.actions ??
        anytimeActions(card, activity, this.options.settings)
      ).filter((id) => !(id in defs))
      return {
        ...facts,
        ref: card.ref,
        project_id: card.projectId,
        title: card.title,
        url: card.url,
        updated_at: card.updatedAt,
        blocked_by_refs: card.blockedBy,
        ...(card.epic ? { epic: card.epic } : {}),
        ...(activity.live ? { live_run: activity.live } : {}),
        ...(activity.lastClosed ? { last_run: activity.lastClosed } : {}),
        actions: [...ids, ...builtin],
        action_defs: this.defsOf(card.projectId, ids),
      }
    })
    return {
      generated_at: this.now().toISOString(),
      projects: await this.projects(projectId),
      tasks,
      capacity: this.options.capacity?.() ?? { running: 0, waiting: 0, paused: 0 },
    }
  }

  /** Lo que miran las guardas y los pasos de una acción sobre esta tarea. */
  async taskFacts(ref: string): Promise<TaskFacts | undefined> {
    const cards = await this.cards()
    const card = cards.find((candidate) => candidate.ref === ref)
    if (!card) return undefined
    const activity = this.activityOf(ref, this.context([ref]))
    return this.factsOf(card, activity, unlocksOf(cards).get(ref) ?? 0)
  }

  /** La tarea, clasificada aunque no esté en la bandeja (`idle`). */
  async item(ref: string): Promise<InboxItem | undefined> {
    const cards = await this.cards()
    const card = cards.find((candidate) => candidate.ref === ref)
    if (!card) return undefined
    const activity = await this.activityFor(card, this.context([ref]))
    const found = classify(card, activity, this.classifyOptions()) ?? {
      group: 'idle',
      kind: 'idle',
      why: `No necesita nada ahora${card.status ? ` (status ${card.status})` : ''}`,
      since: card.updatedAt,
      actions: anytimeActions(card, activity, this.options.settings),
    }
    return this.toItem(card, activity, found, unlocksOf(cards).get(ref) ?? 0)
  }

  async detail(ref: string, executionId?: string): Promise<TaskDetail | undefined> {
    const item = await this.item(ref)
    if (!item) return undefined
    const { activity } = this.options
    const listed = activity.executions({ taskRef: ref, limit: 20 })
    // La última, con sus agentes aunque haya cerrado: si corrió un grupo paralelo, su `agent_id`
    // sólo dice el último que cerró.
    const executions = this.options.liveness?.(listed, (_, index) => index === 0) ?? listed
    const traced = executionId ?? executions.at(0)?.id
    return {
      item,
      executions,
      events: activity.eventsForTask(ref, EVENTS_LIMIT),
      trace: traced ? activity.trace(traced, TRACE_LIMIT) : [],
      activity: { waiting: this.activityOf(ref, this.context([ref])).waiting },
    }
  }

  /** Qué haría cada pipeline con el último evento de la tarea, o con uno de `eventType` armado
   *  sobre el payload de ese último (la card tal cual está). */
  async explain(ref: string, eventType?: string): Promise<ExplainResult | undefined> {
    const last = this.options.activity.lastDispatchedEvent(ref)
    if (!last) return undefined
    const synthetic = eventType !== undefined && eventType !== last.type
    const event = synthetic ? { ...last, id: `explain-${last.id}`, type: eventType } : last
    const decisions = await this.options.explain(event)
    const summary = this.options.activity
      .eventsForTask(ref, EVENTS_LIMIT)
      .find((entry) => entry.id === last.id)?.summary
    return {
      ref,
      event: { type: event.type, summary: summary ?? {} },
      source: synthetic ? 'synthetic' : 'last_event',
      decisions,
    }
  }
}
