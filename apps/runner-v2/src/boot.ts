/**
 * Monta el runner a partir de `.config/`, sin transformar nada:
 *
 *   1. Los servicios: identidad de GitHub (verificada ANTES de montar nada), MCP con `${VAR}`
 *      resuelto y cada servidor probado, el workspace y el provider `anthropic-api`.
 *   2. Las actions de cada scope (`actions/loader.ts`): las del runner (`actions/builtin/`), las
 *      globales de la config y las de cada `projects/<id>/actions/`.
 *   3. Las fuentes: el datasource YAML de la global (lo que declara `runner.yaml`) y el de cada
 *      proyecto (lo que declara su `project.yaml`), cuyas pipelines llevan `scope.projectId`
 *      (`engine/withScope.ts`) y, si algún repo del catálogo trae notas, sus agentes las suman al
 *      prompt (`engine/withRepoPrompts.ts`); las arma `DefinitionPipelineSource`, y releen su índice
 *      si cambia.
 *   4. El engine, desde `engine:` de runner.yaml (`engine/mountEngine.ts`): el store de
 *      ejecuciones en SQLite (`bun-sqlite`), el tick y el clasificador de los `whenText`.
 */
import {
  type DispatchJournal,
  type Engine,
  type EventBus,
  type ExecutionGroups,
  type ExecutionStore,
  isAgent,
  type McpServerRef,
  type Pipeline,
  providerRegistry,
  type ResolvedRoutes,
  type Runnable,
  type TextClassifier,
  withMembers,
} from '@ia-flow/agent-engine'
import { YamlDefinitionSource } from '@ia-flow/agent-engine-datasource-yaml'
import {
  type Catalogs,
  DefinitionPipelineSource,
  type DefinitionSource,
  type HttpSignerLookup,
} from '@ia-flow/agent-engine-definitions'
import { GithubClient } from '@ia-flow/github-api'
import type { GithubAuth } from '@ia-flow/github-auth'
import { SlackClient } from '@ia-flow/slack-api'
import { BUILTIN_ACTIONS } from './actions/builtin/index.js'
import type { RunnerServices } from './actions/defineAction.js'
import { GLOBAL_SOURCE, type LoadedActions, loadActions } from './actions/loader.js'
import { AssistantDesk } from './assistant/AssistantDesk.js'
import type { Boards } from './board/Boards.js'
import { createBoards } from './board/createBoards.js'
import type { ProjectConfig, RunnerConfig } from './config/RunnerConfig.js'
import { LocalClaims } from './engine/LocalClaims.js'
import { mountEngine, type StoreDriver } from './engine/mountEngine.js'
import { revalidateTask } from './engine/revalidateTask.js'
import { withRepoPrompts } from './engine/withRepoPrompts.js'
import { withScope } from './engine/withScope.js'
import { trackWorking } from './engine/workingMarker.js'
import type { CanvasStore } from './flows/canvas/CanvasStore.js'
import { CANVAS_SOURCE, canvasLimits } from './flows/canvas/canvasDocs.js'
import { canvasSource } from './flows/canvas/canvasSource.js'
import { orgConditions } from './flows/canvas/savedConditions.js'
import { resolveGithubAuth, runnerLogin, verifyGithubAuth } from './github/githubAuth.js'
import { deliveryObjects, RunnerWrites } from './github/runnerWrites.js'
import { assertTaskActionsRegistered } from './inbox/TaskActionRunner.js'
import { TaskDesk } from './inbox/TaskDesk.js'
import type { WriteAge } from './intake/actor.js'
import { UserCommentLedger } from './intake/heldComments.js'
import { taskEventCatalog } from './intake/taskEventCatalog.js'
import { resolveMcpCatalog } from './mcp/mcpCatalog.js'
import type { McpHost } from './mcp/mcpHost.js'
import {
  agentConfigValidator,
  canvasAgentProviders,
  validateProviderDefaults,
} from './providers/providers.js'
import { bunSqliteStoreDriver } from './storage/bunSqliteStoreDriver.js'
import { mountWorkspace } from './workspace/mountWorkspace.js'

export interface MountOptions {
  workspaceDir?: string
  log: (line: string) => void
  /** Quién evalúa los `whenText`, en vez del de `runner.yaml` (tests). */
  textClassifier?: TextClassifier
  /** Dónde queda cada evento despachado (`storage/activityStore.ts`). */
  dispatchJournal?: DispatchJournal
  /** Las pipelines del lienzo: con esto se montan las activas como la fuente `canvas`, y sus
   *  ajustes son los topes de la org sobre la cadena de cada evento. */
  canvas?: CanvasStore
  /** Con qué firma un paso `http` con `sign: <fuente>` (las fuentes de `/hooks`). */
  signer?: HttpSignerLookup
  /** Lo gastado (USD estimados) por la cadena de un origin, para el tope de costo. */
  originCost?: (originId: string) => number
  /** Los MCP que levantó este runner (`mcpHost:`): los `mcp` con `hosted` se prueban contra ellos. */
  mcpHost?: McpHost
  /** Sólo tests: la API de GitHub la contesta `githubFetch` (con un token de prueba), no se
   *  resuelven los MCP y las ejecuciones van a `storeDriver` en vez del driver de runner.yaml. */
  testing?: { githubFetch: typeof fetch; storeDriver: StoreDriver; runnerBot?: string }
}

/** Una fuente montada: la global (`runner`) o la de un proyecto. */
export interface MountedSource {
  id: string
  source: DefinitionPipelineSource
}

/** Sin `engine.interrupt.ownSenders`, un login de GitHub App (`<app>[bot]`) es del runner. */
const DEFAULT_OWN_SENDERS = '\\[bot\\]$'

export interface MountedRunner {
  /** Ya suscripto a `bus`: lo que publique un paso (un `emit`, `resolve_task`) se despacha. */
  engine: Engine
  bus: EventBus
  executions?: ExecutionStore
  /** La global primero, después una por proyecto (se recargan en caliente). */
  sources: MountedSource[]
  /** Todas las pipelines, como están ahora. */
  pipelines(): Pipeline[]
  /** Las rutas efectivas de un agente de `pipeline`, con los defaults de su fuente (su
   *  `onError`/`report`) — lo que de verdad va a correr. */
  routesOf(pipeline: Pipeline, agentId: string): ResolvedRoutes
  projects: ProjectConfig[]
  /** Los logins del propio runner (`engine.interrupt.ownSenders`; sin eso, cualquier App): un
   *  webhook suyo de la marca Working es un eco y se descarta en el borde. */
  ownSenders: RegExp
  /** GitHub con la identidad del runner. */
  github: GithubClient
  /** El login con el que el runner escribe en GitHub (`{{runner.bot}}`), si se pudo saber. */
  runnerBot?: string
  /** Los segundos desde la última escritura del runner sobre el objeto de un payload de GitHub. */
  writeAge: WriteAge
  /** El board de cada proyecto. */
  boards: Boards
  githubAuthMode: string
  mcpServers: string[]
  /** Qué actions registró cada scope. */
  actions: Record<string, string[]>
  /** Con qué se arman las definiciones (acciones, providers, MCP, system prompts): para ver si
   *  una config cargaría sin montarla. */
  catalogs: Catalogs
  /** Con qué puede correr un agente del lienzo; el primero es el default. */
  agentProviders: string[]
  /** Los de un proyecto que la config no trae (uno armado con la fuente de un flujo): su board
   *  se arma pero no se usa, porque cargar no corre nada. */
  catalogsFor(project: ProjectConfig): Catalogs
  /** Una action de un proyecto armada con otros servicios (la identidad de una persona). */
  instantiateAction: LoadedActions['instantiate']
  warnings: string[]
  /** Lo que reciben las actions — y los providers que lo necesitan (el worktree). */
  services: RunnerServices
  /** Deja de escuchar el bus y de vencer pausas, y cierra la base de ejecuciones. */
  stop(): void
}

/** El `providerConfig` de cada agente tiene la forma de la config de su provider: se valida al
 *  montar, para que un typo rompa el arranque y no la primera corrida. */
function validateProviderConfigs(
  pipelines: Pipeline[],
  capabilities: Record<string, Runnable>,
  validatorFor: ReturnType<typeof agentConfigValidator>,
): void {
  const steps = [
    // `withMembers`: los agentes de un grupo `parallel` también tienen su config.
    ...pipelines.flatMap((pipeline) =>
      pipeline.do.flatMap(withMembers).map((step) => ({ step, where: pipeline.id })),
    ),
    ...Object.entries(capabilities).map(([name, step]) => ({ step, where: `capacidad ${name}` })),
  ]
  for (const { step, where } of steps) {
    if (!isAgent(step)) continue
    // Cada candidato con la config de SU provider: la de anthropic-api no vale en claude-cli.
    for (const candidate of step.candidates) {
      try {
        validatorFor(candidate.id)?.(candidate.config)
      } catch (err) {
        throw new Error(
          `agente "${step.id}" (${where}), provider ${candidate.id}: ${(err as Error).message}`,
        )
      }
    }
  }
}

/** El tope de cada proyecto (`maxConcurrent` de su `project.yaml`): el grupo de una task es su
 *  `projectId`, que viene en la clave de la ejecución (el scope que publica `resolve_task`). */
function projectGroups(projects: ProjectConfig[]): ExecutionGroups {
  const caps = new Map(projects.map((project) => [project.id, project.maxConcurrent]))
  return {
    of: (key) => {
      try {
        const entry = (JSON.parse(key) as Array<[string, unknown]>).find(([k]) => k === 'projectId')
        return typeof entry?.[1] === 'string' ? entry[1] : undefined
      } catch {
        return undefined
      }
    },
    max: (group) => caps.get(group),
  }
}

async function githubIdentity(opts: MountOptions): Promise<{ auth: GithubAuth; mode: string }> {
  if (opts.testing) return { auth: { getToken: async () => 'test' }, mode: 'test' }
  const resolved = await resolveGithubAuth()
  await verifyGithubAuth(resolved)
  return { auth: resolved.auth, mode: resolved.mode }
}

/** La fuente de un proyecto: sus pipelines con `scope.projectId` y, si algún repo de su catálogo
 *  trae `prompt`, sus agentes con las notas del repo de la task al final del prompt. Sin notas en
 *  el catálogo, los prompts quedan como los escribe el YAML. Un catálogo `dev-flow` cambia sin
 *  reiniciar: sus notas se suman siempre que las haya en el repo de la task. */
function projectSource(project: ProjectConfig): DefinitionSource {
  const scoped = withScope(new YamlDefinitionSource({ id: project.id, ...project.source }), {
    projectId: project.id,
  })
  const notes = project.catalog === 'dev-flow' || project.repos.some((repo) => repo.prompt?.trim())
  return notes ? withRepoPrompts(scoped) : scoped
}

export async function mountRunner(cfg: RunnerConfig, opts: MountOptions): Promise<MountedRunner> {
  const warnings: string[] = []
  const { auth, mode: githubAuthMode } = await githubIdentity(opts)
  // Lo que el runner escribe en GitHub, para reconocer su eco (`edad_escritura_runner`).
  const writes = new RunnerWrites()
  const github = new GithubClient({
    auth,
    onWrite: writes.record,
    ...(opts.testing ? { fetchImpl: opts.testing.githubFetch } : {}),
  })
  const runnerBot = opts.testing
    ? opts.testing.runnerBot
    : await runnerLogin(auth, () => github.requestJson('/user'))
  if (!runnerBot) warnings.push('no se pudo saber el login del runner en GitHub ({{runner.bot}})')
  const mcpServers: Record<string, McpServerRef> = opts.testing
    ? {}
    : await resolveMcpCatalog(cfg.mcp, auth, warnings, (id) => opts.mcpHost?.upstreamOf(id))

  const { workspace, session } = mountWorkspace({
    ...(opts.workspaceDir ? { root: opts.workspaceDir } : {}),
    githubToken: () => auth.getToken(),
    log: opts.log,
  })

  const boards = createBoards(cfg.projects, github, cfg.inbox.labels.blocked)
  const services: RunnerServices = {
    github,
    boards,
    workspace,
    session,
    // La credencial de los `git` de red de un `bash_run` con `githubAuth`: el agente publica su rama.
    gitCredential: () => auth.getToken(),
    slack: new SlackClient({ token: () => process.env.SLACK_BOT_TOKEN }),
    slackUsers: cfg.slack.users,
    assistant: new AssistantDesk(),
    tasks: new TaskDesk(),
    userComments: new UserCommentLedger(),
    localClaims: new LocalClaims(cfg.inbox.labels.local),
    log: opts.log,
  }
  const actions = await loadActions(cfg.actions, cfg.projects, services, BUILTIN_ACTIONS)
  assertTaskActionsRegistered(cfg.projects, actions.registered, GLOBAL_SOURCE)
  // `systemPrompts`: los de la config (`runner.yaml`), que cualquier agente nombra por id.
  const catalogs = {
    ...actions.catalogs,
    providers: providerRegistry,
    mcpServers,
    systemPrompts: cfg.systemPrompts,
    ...(opts.signer ? { signer: opts.signer } : {}),
    // Los eventos de una task y sus campos: un `when` sobre un campo que no existe no carga.
    events: taskEventCatalog(),
    ...(cfg.engine.unknownWhenField ? { unknownWhenField: cfg.engine.unknownWhenField } : {}),
  }
  const agentProviders = canvasAgentProviders(cfg.providers)

  const globalSource = new DefinitionPipelineSource(
    new YamlDefinitionSource({ id: GLOBAL_SOURCE, ...cfg.source }),
    catalogs,
  )
  const canvasStore = opts.canvas
  const sources: MountedSource[] = [
    { id: GLOBAL_SOURCE, source: globalSource },
    ...cfg.projects.map((project) => ({
      id: project.id,
      source: new DefinitionPipelineSource(projectSource(project), catalogs),
    })),
    ...(canvasStore
      ? [
          {
            id: CANVAS_SOURCE,
            source: new DefinitionPipelineSource(
              canvasSource({
                store: canvasStore,
                conditions: () => orgConditions(canvasStore),
                composites: () => canvasStore.composites(),
                context: () => ({ runner: runnerBot ? { bot: runnerBot } : {} }),
                provider: () => agentProviders[0],
                warn: (line) => opts.log(`→ aviso: ${line}`),
              }),
              catalogs,
            ),
          },
        ]
      : []),
  ]

  const mounted = mountEngine(cfg.engine, {
    baseDir: cfg.dir,
    sources: sources.map((entry) => entry.source),
    drivers: { 'bun-sqlite': opts.testing?.storeDriver ?? bunSqliteStoreDriver },
    groups: projectGroups(cfg.projects),
    // Las de la fuente global, en vivo: editar `sources.capabilities` recarga sin reiniciar.
    capabilities: (name) => globalSource.capabilities[name],
    ...(opts.textClassifier ? { textClassifier: opts.textClassifier } : {}),
    ...(opts.dispatchJournal ? { dispatchJournal: opts.dispatchJournal } : {}),
    // Una pipeline que esperó detrás de otra ejecución vuelve a mirar la card antes de correr.
    revalidate: revalidateTask(boards),
    ...(opts.canvas ? { originLimits: canvasLimits(opts.canvas) } : {}),
    ...(opts.originCost ? { originCost: opts.originCost } : {}),
  })
  services.localClaims.connect(mounted.executions)
  // `Working = Yes` en la card mientras su ejecución corre (ver `project.yaml` → workingMarker).
  const stopWorking = mounted.executions
    ? trackWorking(mounted.executions, cfg.projects, github, boards, opts.log)
    : () => {}
  const pipelines = () => sources.flatMap((entry) => entry.source.list())
  try {
    validateProviderDefaults(cfg.providers)
    validateProviderConfigs(
      pipelines(),
      globalSource.capabilities,
      agentConfigValidator(cfg.providers),
    )
  } catch (err) {
    mounted.stop()
    throw err
  }

  return {
    engine: mounted.engine,
    bus: mounted.bus,
    ...(mounted.executions ? { executions: mounted.executions } : {}),
    sources,
    pipelines,
    routesOf: (pipeline, agentId) => {
      const owner = sources.find((entry) => entry.source.list().includes(pipeline))
      return pipeline.routesOf(agentId, owner?.source.defaults)
    },
    projects: cfg.projects,
    ownSenders: new RegExp(cfg.engine.interrupt?.ownSenders ?? DEFAULT_OWN_SENDERS),
    github,
    ...(runnerBot ? { runnerBot } : {}),
    writeAge: (payload) => writes.ageOf(deliveryObjects(payload)),
    boards,
    githubAuthMode,
    mcpServers: Object.keys(mcpServers),
    actions: actions.registered,
    catalogs,
    agentProviders,
    catalogsFor: (project) => ({
      ...catalogs,
      ...actions.catalogsFor(project, { ...services, boards: createBoards([project], github) }),
    }),
    instantiateAction: actions.instantiate,
    warnings,
    services,
    stop: () => {
      stopWorking()
      mounted.stop()
    },
  }
}
