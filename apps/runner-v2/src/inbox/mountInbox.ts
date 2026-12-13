/**
 * La bandeja y el asistente sobre un runner montado (`--serve`): los arma con el engine, la base de
 * actividad y GitHub, los conecta al stream de cambios y devuelve la API para el mismo puerto de
 * los webhooks. Composición: la lógica vive en cada pieza.
 */
import { dirname } from 'node:path'
import { createEvent } from '@ia-flow/agent-engine'
import type {
  CanvasPipeline,
  CompositeAction,
  RunnerCapacity,
  RunnerResources,
  RunnerStreamEvent,
  SavedCondition,
} from '@ia-flow/shared'
import { addLogSink } from '@ia-flow/telemetry'
import { actionCatalog } from '../actions/actionCatalog.js'
import { BUILTIN_FAMILIES } from '../actions/builtin/index.js'
import { GLOBAL_SOURCE } from '../actions/loader.js'
import { Assistant } from '../assistant/Assistant.js'
import { withLiveness } from '../assistant/liveness.js'
import type { MountedRunner } from '../boot.js'
import { gitConfigFromEnv } from '../config/gitConfigSource.js'
import type { RunnerConfig } from '../config/RunnerConfig.js'
import { githubAppAccessFromEnv } from '../flows/appCredentials.js'
import { CANVAS_SOURCE } from '../flows/canvas/canvasDocs.js'
import { canvasProblems } from '../flows/canvas/canvasProblems.js'
import { orgConditions, SEEDED_CONDITIONS } from '../flows/canvas/savedConditions.js'
import { githubConfigRepo } from '../flows/configRepo.js'
import { buildFlowCatalog } from '../flows/flowCatalog.js'
import { runnerFlowCatalogs, runnerFlowConfig } from '../flows/runnerDefinitions.js'
import { runnerIssueBoards, runnerProjects } from '../flows/runnerProjects.js'
import { runnerSignals } from '../flows/runnerSignals.js'
import { DeviceFlow } from '../github/deviceFlow.js'
import type { ApiRouter } from '../http/ApiRouter.js'
import { GITHUB_WEBHOOK_PATH } from '../http/server.js'
import { SseHub } from '../http/sse.js'
import type { Delivery } from '../intake/dispatch.js'
import { dispatchRaw } from '../intake/dispatch.js'
import { providerIds } from '../providers/providers.js'
import type { ActivityStore } from '../storage/activityStore.js'
import { taskOfKey } from './ActivityPort.js'
import { actingAs } from './actingAs.js'
import { BoardMoves } from './BoardMoves.js'
import type { BoardSpec } from './BoardReader.js'
import { configSummary } from './configSummary.js'
import { EpicReader } from './EpicReader.js'
import { InboxService } from './InboxService.js'
import { IngressService } from './IngressService.js'
import { issueBoards } from './issueBoards.js'
import { issuesWebhookRepo, RepoIssuesReader } from './RepoIssuesReader.js'
import { RunnerLogs } from './RunnerLogs.js'
import { redispatchEvent } from './redispatchEvent.js'
import { noOpReason, relaunchEvent } from './relaunch.js'
import { resumeStage } from './resumeStage.js'
import { runnerApi } from './runnerApi.js'
import { toTraceEntry } from './SqliteActivity.js'
import { TaskActions } from './TaskActions.js'

export interface MountedInbox {
  api: ApiRouter
  /** Un webhook verificado: la bandeja relee el board en segundo plano y, si es un `issues.*`,
   *  suelta lo leído de ese repo (`GET /api/repos/issues`). */
  delivered(delivery: Delivery): void
  close(): void
}

/** Las `taskActions` que declaró un proyecto; sin proyecto o sin declaraciones, ninguna. */
const taskActionsOf = (cfg: RunnerConfig, projectId: string) =>
  cfg.projects.find((project) => project.id === projectId)?.taskActions ?? {}

/** Lo que tiene el runner para correr: sus corridas y los lugares que le quedan. */
function capacityOf(
  stats: { running: number; waiting: number; paused: number } | undefined,
  maxConcurrent: number | undefined,
): RunnerCapacity {
  const { running, waiting, paused } = stats ?? { running: 0, waiting: 0, paused: 0 }
  return {
    running,
    waiting,
    paused,
    ...(maxConcurrent !== undefined
      ? { max_concurrent: maxConcurrent, free: Math.max(0, maxConcurrent - running) }
      : {}),
  }
}

/** Cuántos eventos de la task se miran para saber a qué etapa volver. */
const RESUME_EVENTS = 50

/** Cada cuánto se borra lo viejo de la base de actividad. */
const PRUNE_EVERY_MS = 3_600_000

export function mountInbox(
  mounted: MountedRunner,
  cfg: RunnerConfig,
  store: ActivityStore,
  options: {
    version: string
    log: (line: string) => void
    /** `GET /api/resources` (lo arma `main.ts`: necesita los hosts). */
    resources?: () => RunnerResources
  },
): MountedInbox {
  // La config que lee el runner, si viene de un repo de GitHub: ahí se proponen los flujos.
  const fromGit = gitConfigFromEnv(process.env, '')
  const publishTarget =
    fromGit && /^[\w.-]+\/[\w.-]+$/.test(fromGit.repo)
      ? { repo: fromGit.repo, path: fromGit.path, base: fromGit.ref }
      : undefined
  const specs: BoardSpec[] = cfg.projects.map((project) => ({
    projectId: project.id,
    board: project.board,
    when: project.when,
    // Leído al usarlo: el catálogo `dev-flow` cambia sin reiniciar (T69).
    get repos() {
      return project.repos.flatMap((repo) =>
        repo.githubOwner && repo.githubRepo ? [`${repo.githubOwner}/${repo.githubRepo}`] : [],
      )
    },
  }))
  const boards = mounted.boards
  const repoIssues = new RepoIssuesReader(mounted.github)
  const inbox = new InboxService({
    projects: specs,
    board: boards,
    repoIssues,
    activity: store.activity,
    waitingKeys: () => mounted.executions?.waitingKeys() ?? [],
    explain: async (event) => {
      const decisions = await mounted.engine.explain(
        createEvent(event.type, event.payload, { ...(event.scope ? { scope: event.scope } : {}) }),
      )
      return decisions.map((decision) => ({
        pipeline_id: decision.pipelineId,
        source_id: decision.sourceId,
        verdict: decision.verdict,
        ...(decision.reason ? { reason: decision.reason } : {}),
      }))
    },
    settings: cfg.inbox,
    taskActions: (projectId) => taskActionsOf(cfg, projectId),
    capacity: () => capacityOf(mounted.executions?.stats, cfg.engine.executions?.maxConcurrent),
    liveness: (executions, withAgents) =>
      withLiveness(executions, store.traceInsight, new Date(), withAgents),
    // La base vive en un disco de red: armarla cuesta ~1 s. Se rearma con cada cambio (`changed`).
    cacheMs: 15_000,
  })

  const hub = new SseHub<RunnerStreamEvent>()
  const logs = new RunnerLogs()
  const changed = (ref: string | undefined) => {
    // Lo que avisa a quien mira también suelta la bandeja ya armada: el próximo pedido la rearma.
    inbox.invalidate()
    if (ref) hub.publish({ type: 'inbox', refs: [ref] })
  }
  const unsubscribe = [
    store.onTrace((record) => hub.publish({ type: 'trace', entry: toTraceEntry(record) })),
    store.onDispatch((entry) => changed(entry.event.scope?.issue as string | undefined)),
    mounted.executions?.observe((record) => changed(taskOfKey(record.key).taskRef)) ?? (() => {}),
    store.improvements.onChange(() => hub.publish({ type: 'improvements' })),
    // La bandeja se sirve vieja mientras se relee: cuando la relectura trae cards distintas, quien
    // mira (la web, el menubar) se entera y vuelve a pedir — sin esperar los segundos del board.
    boards.onCardsChanged((refs) => {
      inbox.invalidate()
      hub.publish({ type: 'inbox', refs })
    }),
    addLogSink(logs.sink),
  ]

  /** Una task tomada por una sesión local (`inbox.labels.local`) no se relanza desde acá:
   *  competiría con la sesión que la trabaja. */
  const assertNotClaimed = (ref: string, labels: readonly string[]) => {
    if (mounted.services.localClaims.claimed(labels)) {
      throw new Error(`${ref} la tomó una sesión local (${cfg.inbox.labels.local}): no se relanza`)
    }
  }

  /** Despacha un cambio de columna sintético a `status` (default: la columna actual de la card). */
  const rerunColumn = async (ref: string, by: string, status?: string) => {
    const card = await inbox.card(ref)
    if (!card) throw new Error(`${ref} no está en el board`)
    assertNotClaimed(ref, card.labels)
    const column = status ?? card.status
    if (!column) throw new Error(`${ref} no está en ninguna columna`)
    const delivery = boards.of(card.projectId).statusChange(card, column, by)
    dispatchRaw(mounted, delivery, options.log).catch((err: unknown) => {
      options.log(
        `re-ejecutar ${column} ${ref}: ${err instanceof Error ? err.message : String(err)}`,
      )
    })
    return `volví a correr ${column} para ${ref}`
  }

  // Lo que el runner sabe hacerle a una task: lo usan las acciones de la bandeja y, por
  // `services.tasks`, las actions `redispatch_task` y `rerun_review` de una `taskActions`.
  const taskDesk = {
    redispatch: async (ref: string, by: string) => {
      // El último evento se despacha directo, sin pasar por el intake: el `when` que descarta una
      // task tomada en local no lo ve. Se mira la card como está.
      const card = await inbox.card(ref)
      if (card) assertNotClaimed(ref, card.labels)
      const last = relaunchEvent(store.activity, ref)
      if (!last) throw new Error(`${ref} no tiene un evento que volver a despachar`)
      const event = redispatchEvent(last)
      // Con algo vivo en la task el evento le puede llegar a ella (inyectado, o despertando su
      // pausa) aunque ninguna pipeline lo tome: sólo sin nada vivo un despacho vacío es un no-op.
      const live = store.activity.executions({
        taskRef: ref,
        statuses: ['running', 'paused'],
        limit: 1,
      })
      const noOp =
        live.length > 0 ? undefined : noOpReason(last, await mounted.engine.explain(event))
      if (noOp) throw new Error(`${ref}: ${noOp}`)
      options.log(`relanzar ${ref}: ${last.type} (por ${by})`)
      // Corre en segundo plano: una corrida de un agente dura minutos.
      mounted.engine.dispatch(event).catch((err: unknown) => {
        options.log(`relanzar ${ref}: ${err instanceof Error ? err.message : String(err)}`)
      })
      return `volví a despachar ${last.type}`
    },
    // Como si la persona hubiera movido la card a Review: el intake lee la card y el PR frescos, y
    // el pipeline de review corre con sus condiciones de siempre (PR abierto, sin blockers).
    rerunReview: (ref: string, by: string) => rerunColumn(ref, by, cfg.inbox.statuses.review),
    // Lo mismo con la columna en la que está la card (Refine, Build): su pipeline arranca de nuevo.
    rerunStage: (ref: string, by: string) => rerunColumn(ref, by),

    // Una pausada se cancela (no vence ni despierta, no aplica salidas); a una que corre se le
    // pide al agente que ceda su turno (tampoco aplica salidas: corre su `onInterrupt`).
    stop: (ref: string, by: string) => {
      const live = store.activity.executions({
        taskRef: ref,
        statuses: ['running', 'paused'],
        limit: 1,
      })[0]
      const execution = live ? mounted.executions?.current(live.key) : undefined
      if (execution?.status === 'paused') {
        execution.cancel(`${by} la paró desde la bandeja`)
        options.log(`${ref}: ${by} canceló la ejecución pausada ${execution.id}`)
        return 'cancelé la ejecución pausada'
      }
      const asked = execution?.interrupt(
        { by: 'inbox', event: 'inbox.stop', reason: `${by} pidió que pare desde la bandeja` },
        `${by} pidió desde la bandeja que termines ahora: cerrá tu turno con lo que tengas.`,
      )
      if (!asked) throw new Error(`${ref} no tiene un agente corriendo al que pedirle que pare`)
      return 'le pedí al agente que termine su turno'
    },

    // Los contadores de `maxRuns` son por clave de ejecución (el scope de la task): la de su
    // última ejecución. Sin ninguna, no hay nada contado.
    // `task.news` del intake: lo posterior al arranque de la última corrida cerrada. El arranque,
    // no el cierre: lo que llegó mientras corría puede no haberlo visto.
    lastRunAt: (ref: string) =>
      store.activity.executions({ taskRef: ref, statuses: ['done', 'failed'], limit: 1 })[0]
        ?.started_at,
    resetRuns: (ref: string, by: string) => {
      const last = store.activity.executions({ taskRef: ref, limit: 1 })[0]
      if (!last) return `${ref} no tenía corridas contadas`
      mounted.executions?.resetRuns(last.key)
      options.log(`${ref}: ${by} reinició sus topes de corridas`)
      return 'reinicié los topes de corridas de la task'
    },
  }
  mounted.services.tasks.connect(taskDesk)

  const actions = new TaskActions({
    inbox,
    boards,
    settings: cfg.inbox,
    taskActions: (projectId) => taskActionsOf(cfg, projectId),
    instantiate: (projectId, name, client) =>
      mounted.instantiateAction(name, projectId, actingAs(mounted.services, client)),
    noteUserComment: (id) => mounted.services.userComments.note(id),
    redispatch: taskDesk.redispatch,
    rerunReview: taskDesk.rerunReview,
    rerunStage: taskDesk.rerunStage,
    stop: taskDesk.stop,
    resumeStage: (ref, current) =>
      resumeStage(
        store.activity.eventsForTask(ref, RESUME_EVENTS),
        store.activity.executions({ taskRef: ref, limit: 1 })[0],
        cfg.inbox.statuses,
        current,
      ),
    // Tras una acción desde la bandeja: la relectura va en segundo plano y avisa con lo que cambió.
    changed: (ref) => {
      boards.markStale()
      changed(ref)
    },
  })

  const moves = new BoardMoves({
    inbox,
    isLive: (ref) =>
      store.activity.executions({ taskRef: ref, statuses: ['running', 'paused'], limit: 1 })
        .length > 0,
    board: (projectId) => boards.of(projectId),
    projects: specs.map((spec) => spec.projectId),
    todo: cfg.inbox.statuses.todo,
    changed: (ref) => {
      boards.markStale()
      changed(ref)
    },
  })

  const config = (options?: { fullPromptOf?: string }) =>
    configSummary(
      {
        projects: specs.map((spec) => ({ id: spec.projectId, board: spec.board })),
        providers: cfg.providers,
        mcp: cfg.mcp,
        pipelines: () =>
          mounted.sources.flatMap(({ id, source }) =>
            source.list().map((pipeline) => ({ pipeline, sourceId: id })),
          ),
        routesOf: mounted.routesOf,
      },
      options,
    )

  // El asistente son las capacidades `assistant` y `assistant.<id>` (agentes de la fuente global);
  // sus tools leen de acá.
  mounted.services.assistant.connect({
    inbox,
    activity: store.activity,
    config,
    improvements: store.improvements,
    traces: store.traceInsight,
    status: () => ({
      projects: specs.map((spec) => `${spec.projectId} (${boards.of(spec.projectId).describe()})`),
      // Donde se abre un issue para el board de cada proyecto (`assistant_draft_issue`).
      repos: Object.fromEntries(specs.map((spec) => [spec.projectId, spec.repos ?? []])),
      providers: Object.keys(cfg.providers),
      executions: mounted.executions?.stats,
      webhookSecret: Boolean(process.env.IA_FLOW_WEBHOOK_SECRET?.trim()),
      watchingInbox: hub.size,
    }),
  })
  const assistant = new Assistant({
    capabilities: mounted.engine.capabilities,
    desk: mounted.services.assistant,
    conversations: store.conversations,
    agents: cfg.assistantAgents,
  })

  const clientId = process.env.IA_FLOW_GITHUB_CLIENT_ID?.trim()
  const api = runnerApi({
    token: process.env.IA_FLOW_API_TOKEN,
    version: options.version,
    projects: specs.map((spec) => ({ id: spec.projectId, board: spec.board })),
    inbox,
    actions,
    moves,
    epics: new EpicReader(mounted.github, async () =>
      (await Promise.all(specs.map((spec) => boards.cards(spec)))).flat(),
    ),
    assistant,
    conversations: store.conversations,
    improvements: store.improvements,
    issueBoard: issueBoards({
      projects: specs,
      statuses: async (projectId) => (await boards.meta({ projectId })).statuses,
      labelBoards: cfg.inbox.issueBoards,
    }),
    logs,
    ...(options.resources ? { resources: options.resources } : {}),
    ingress: new IngressService({
      log: store.activity,
      retentionDays: cfg.inbox.retentionDays,
      // Qué entradas tiene el runner lo dice su ambiente: sin el secret no acepta webhooks, sin el
      // app token no abre Slack.
      sources: [
        {
          id: 'github',
          name: 'GitHub',
          kind: 'webhook',
          endpoint: GITHUB_WEBHOOK_PATH,
          configured: Boolean(process.env.IA_FLOW_WEBHOOK_SECRET?.trim()),
          missing: 'IA_FLOW_WEBHOOK_SECRET',
        },
        {
          id: 'slack',
          name: 'Slack',
          kind: 'socket',
          configured: Boolean(process.env.SLACK_APP_TOKEN?.trim()),
          missing: 'SLACK_APP_TOKEN',
        },
      ],
    }),
    ...(clientId
      ? {
          deviceFlow: new DeviceFlow({
            clientId,
            scopes: process.env.IA_FLOW_GITHUB_SCOPES?.trim() || undefined,
          }),
        }
      : {}),
    config,
    flows: {
      store: store.flows,
      catalog: async () =>
        buildFlowCatalog({
          repos: specs.flatMap((spec) => spec.repos ?? []),
          projects: await runnerProjects(specs.map((spec) => boards.of(spec.projectId))),
          issueBoards: runnerIssueBoards(cfg.projects),
          providers: providerIds(cfg.providers),
          signals: runnerSignals(cfg),
          configProjects: cfg.projects.map((project) => project.id),
          ...(publishTarget ? { publishTarget } : {}),
        }),
      runner: {
        config: runnerFlowConfig(cfg.projects),
        catalogs: runnerFlowCatalogs(cfg.projects, mounted),
      },
      publish: { root: dirname(cfg.runnerPath), repo: githubConfigRepo(mounted.github) },
    },
    ...appFlows(store, mounted),
    hub,
    log: options.log,
  })

  store.prune()
  const pruning = setInterval(() => store.prune(), PRUNE_EVERY_MS)
  pruning.unref()

  return {
    api,
    delivered: (delivery) => {
      boards.markStale()
      const repo = issuesWebhookRepo(delivery.event, delivery.payload)
      if (repo) repoIssues.invalidate(repo)
    },
    close: () => {
      clearInterval(pruning)
      for (const stop of unsubscribe) stop()
      hub.close()
    },
  }
}

/** La página de config de la GitHub App, si el ambiente trae sus credenciales. */
function appFlows(store: ActivityStore, mounted: MountedRunner) {
  const access = githubAppAccessFromEnv()
  if (!access) return {}
  // El lienzo es de la instalación con la que corre el runner (`IA_FLOW_GITHUB_APP_INSTALLATION_ID`).
  const installation = Number(process.env.IA_FLOW_GITHUB_APP_INSTALLATION_ID)
  const context = () => ({ runner: mounted.runnerBot ? { bot: mounted.runnerBot } : {} })
  const canvas =
    Number.isInteger(installation) && installation > 0
      ? {
          canvas: {
            access,
            installation,
            store: store.canvas,
            inMemory: store.inMemory,
            samples: store.samples,
            schemas: store.schemas,
            hooks: store.hooks,
            devFlow: { store: store.devFlow, access },
            actions: () =>
              actionCatalog(
                mounted.actions[GLOBAL_SOURCE] ?? [],
                (name) => mounted.instantiateAction(name, CANVAS_SOURCE, mounted.services),
                BUILTIN_FAMILIES,
              ),
            conditions: () => orgConditions(store.canvas),
            seeded: SEEDED_CONDITIONS,
            bot: () => mounted.runnerBot,
            events: (type: string, limit: number) =>
              store.activity.ingressEvents(type, limit).filter((event) => event.type === type),
            chain: (originId: string) => ({
              origin_id: originId,
              events: store.activity.eventsForOrigin(originId),
              cost_usd: store.activity.originCost(originId),
            }),
            problems: (
              pipeline: CanvasPipeline,
              conditions?: readonly SavedCondition[],
              composites?: readonly CompositeAction[],
            ) =>
              canvasProblems({
                pipeline,
                conditions: conditions ?? orgConditions(store.canvas),
                context: context(),
                catalogs: mounted.catalogs,
                others: store.canvas.list().filter((other) => other.enabled),
                provider: mounted.agentProviders[0],
                composites: composites ?? store.canvas.composites(),
              }),
            providers: () => mounted.agentProviders,
          },
        }
      : {}
  return { appFlows: { access, flowsIn: store.flowsIn }, ...canvas }
}
