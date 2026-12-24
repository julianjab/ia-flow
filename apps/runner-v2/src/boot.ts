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
 *   4. Con `app:` en runner.yaml (y la base que abre `main.ts`), los ámbitos de la App
 *      (`app/AppScopes.ts`): una fuente en SQLite por repo o Project con el flujo prendido, y su
 *      proyecto sintético en el registro. Entran y salen con el runner corriendo.
 *   5. El engine, desde `engine:` de runner.yaml (`engine/mountEngine.ts`): el store de
 *      ejecuciones en SQLite (`bun-sqlite`), el tick y el clasificador de los `whenText`. Lee las
 *      fuentes en cada evento: las fijas y las de los ámbitos prendidos.
 */
import { dirname } from 'node:path'
import {
  type ConversationMemory,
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
  DefinitionPipelineSource,
  type DefinitionSource,
  type SubagentRequest,
  unknownTriggersWarning,
} from '@ia-flow/agent-engine-definitions'
import { GithubClient } from '@ia-flow/github-api'
import type { GithubAuth } from '@ia-flow/github-auth'
import { SlackClient } from '@ia-flow/slack-api'
import type { ShellRunner } from '@ia-flow/workspace'
import { BUILTIN_ACTIONS } from './actions/builtin/index.js'
import type { RunnerServices } from './actions/defineAction.js'
import { GLOBAL_SOURCE, type LoadedActions, loadActions, templateScope } from './actions/loader.js'
import type { AppScopeStore } from './app/AppScope.js'
import { AppScopes, type AppScopesOptions, type ScopeDefinitions } from './app/AppScopes.js'
import { type EventSamples, recordSamples } from './app/EventSamples.js'
import { checkAppIntake } from './app/intakeCoverage.js'
import { type BlockDefinitions, ScopeBlocks } from './app/ScopeBlocks.js'
import { ScopeCatalog } from './app/ScopeCatalog.js'
import type { ScopeEvents } from './app/scopeReplay.js'
import { AssistantDesk } from './assistant/AssistantDesk.js'
import { loadSlackProposalKey } from './assistant/slack/proposalKey.js'
import { ProposalSigner } from './assistant/slack/proposalSigner.js'
import { SlackProposals } from './assistant/slack/SlackProposals.js'
import type { Boards } from './board/Boards.js'
import { createBoards } from './board/createBoards.js'
import { ProjectRegistry } from './config/ProjectRegistry.js'
import type { ProjectConfig, RunnerConfig } from './config/RunnerConfig.js'
import { runnerHome } from './config/runnerHome.js'
import { SubagentDesk } from './delegate/SubagentDesk.js'
import { commentFeedback } from './engine/commentFeedback.js'
import { LocalClaims } from './engine/LocalClaims.js'
import { memoryDriver, mountEngine, type StoreDriver } from './engine/mountEngine.js'
import { revalidateTask } from './engine/revalidateTask.js'
import { withRepoPrompts } from './engine/withRepoPrompts.js'
import { withScope } from './engine/withScope.js'
import { trackWorking } from './engine/workingMarker.js'
import { resolveGithubAuth, verifyGithubAuth } from './github/githubAuth.js'
import {
  type AppCredentials,
  type InstallationClients,
  installationClients,
  installationServices,
  repoClients,
} from './github/InstallationClients.js'
import { EXIT_SCHEMAS } from './inbox/question.js'
import { assertTaskActionsRegistered } from './inbox/TaskActionRunner.js'
import { TaskDesk } from './inbox/TaskDesk.js'
import { UserCommentLedger } from './intake/heldComments.js'
import { WHEN_TEXT_EXPENDABLE } from './intake/payload.js'
import { SlackClickSecrets } from './intake/slackClickSecrets.js'
import { inheritedTaskFields, isRawType, taskEventCatalog } from './intake/taskEventCatalog.js'
import { readOnlyMcpOf, resolveMcpCatalog } from './mcp/mcpCatalog.js'
import type { McpHost } from './mcp/mcpHost.js'
import {
  agentConfigValidator,
  CLAUDE_CLI_TYPE,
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
  /** Dónde guardan su conversación los agentes con `conversation:` (`engine/agentConversations.ts`).
   *  Sin esto, arrancan de cero en cada ejecución. */
  conversations?: ConversationMemory
  /** Los MCP que levantó este runner (`mcpHost:`): los `mcp` con `hosted` se prueban contra ellos. */
  mcpHost?: McpHost
  /** Sólo tests: la API de GitHub la contesta `githubFetch` (con un token de prueba), no se
   *  resuelven los MCP y las ejecuciones van a `storeDriver` en vez del driver de runner.yaml. */
  testing?: {
    githubFetch: typeof fetch
    storeDriver: StoreDriver
    /** La App de prueba (una clave efímera): con esto, cada instalación pide su token por
     *  `githubFetch`. La del runner (`installationId`) sigue con el token de prueba. */
    app?: AppCredentials & { installationId?: number }
    /** Otra identidad que la de prueba (un runner propio con el broker, `resolveGithubAuth`). */
    identity?: { auth: GithubAuth; mode: string; installationId?: number }
    /** Los `git` del workspace (para ver con qué token corre cada uno) y de dónde clona (un
     *  remoto local). */
    workspace?: {
      shell?: ShellRunner
      cloneUrl?: (repo: { githubOwner: string; githubRepo: string }) => string
    }
  }
  /** Sin red ni base: identidad de GitHub de prueba, sin MCP, ejecuciones en memoria y un `fetch`
   *  que tira. Para armar el engine de una config y preguntarle en seco (`--replay-events`). */
  offline?: boolean
  /** La App (`app:` de runner.yaml): dónde están sus ámbitos y sus definiciones (`main.ts` abre la
   *  base; los tests, en memoria). Sin esto —o `offline`—, no se monta ningún ámbito. */
  app?: {
    definitions: ScopeDefinitions & BlockDefinitions
    scopes: AppScopeStore
    /** Dónde guardar las muestras de eventos de task de cada instalación (el dry-run). */
    samples?: EventSamples
    /** Los eventos guardados de la fuente de cada ámbito (el replay). */
    events?: ScopeEvents
  }
}

/** Una fuente montada: la global (`runner`) o la de un proyecto. */
export interface MountedSource {
  id: string
  source: DefinitionPipelineSource
}

/** Cuántos lugares de una config se nombran en el aviso de `routes`; el resto, contado. */
const DEPRECATION_SHOWN = 3

/**
 * El aviso de arranque de la forma vieja `routes` (core v3: `exits` en el agente, `outcomes` en la
 * pipeline): UNA línea para toda la config, con cuántos lugares y los primeros, relativos a su
 * carpeta. Sin ninguno, nada.
 */
export function routesDeprecation(places: string[], dir: string): string | undefined {
  if (places.length === 0) return undefined
  const short = places.map((place) => place.replace(`${dir}/`, ''))
  const rest = short.length - DEPRECATION_SHOWN
  const shown = short.slice(0, DEPRECATION_SHOWN).join('; ')
  return `la config usa la forma vieja routes en ${places.length} lugar(es) (${shown}${rest > 0 ? `; y ${rest} más` : ''}) — las salidas van en exits y la pipeline las reclama en outcomes`
}

/** Sin `engine.interrupt.ownSenders`, un login de GitHub App (`<app>[bot]`) es del runner. */
const DEFAULT_OWN_SENDERS = '\\[bot\\]$'

export interface MountedRunner {
  /** Ya suscripto a `bus`: lo que publique un paso (un `emit`, `resolve_task`) se despacha. */
  engine: Engine
  bus: EventBus
  executions?: ExecutionStore
  /** La global primero, después una por proyecto (se recargan en caliente) y una por ámbito de la
   *  App prendido (entran y salen en vivo): leelo en cada uso. */
  sources: MountedSource[]
  /** Todas las pipelines, como están ahora. */
  pipelines(): Pipeline[]
  /** Las rutas efectivas de un agente de `pipeline`, con los defaults de su fuente (su
   *  `onError`/`report`) — lo que de verdad va a correr. */
  routesOf(pipeline: Pipeline, agentId: string): ResolvedRoutes
  /** Los proyectos de ahora (`registry.list()`): leelo en cada uso, no lo guardes. */
  readonly projects: ProjectConfig[]
  /** Los proyectos en vivo: los del YAML al arrancar y los que entren o salgan después. */
  registry: ProjectRegistry
  /** Los logins del propio runner (`engine.interrupt.ownSenders`; sin eso, cualquier App): un
   *  webhook suyo de la marca Working es un eco y se descarta en el borde. */
  ownSenders: RegExp
  /** GitHub con la identidad del runner. */
  github: GithubClient
  /** GitHub con la instalación de `owner/repo` (`ProjectRegistry.installationOf`); un repo sin
   *  instalación, el de siempre. Para quien lee un repo sin pasar por un proyecto: la bandeja, la
   *  CLI, la limpieza de worktrees. */
  githubForRepo(owner: string, repo: string): GithubClient
  /** El token de una instalación con su vencimiento, para el runner propio que lo pide (B7b): sólo
   *  con la App (`InstallationClients.tokenFor`). */
  installationToken: InstallationClients['tokenFor']
  /** El board de cada proyecto. */
  boards: Boards
  githubAuthMode: string
  mcpServers: string[]
  /** Qué actions registró cada scope. */
  actions: Record<string, string[]>
  /** Una action de un proyecto armada con otros servicios (la identidad de una persona). */
  instantiateAction: LoadedActions['instantiate']
  warnings: string[]
  /** Lo que reciben las actions — y los providers que lo necesitan (el worktree). */
  services: RunnerServices
  /** La App: prender o apagar el flujo de un ámbito. Sólo con `app:` en runner.yaml y
   *  `MountOptions.app`. */
  app?: AppScopes
  /** Los bloques de la fuente de cada ámbito de la App (leer, guardar, validar, exportar). Con
   *  `app`. */
  blocks?: ScopeBlocks
  /** Probar la fuente de cada ámbito en seco: sus eventos, sus muestras, sus acciones. Con
   *  `app`. */
  catalog?: ScopeCatalog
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
function projectGroups(registry: ProjectRegistry): ExecutionGroups {
  return {
    of: (key) => {
      try {
        const entry = (JSON.parse(key) as Array<[string, unknown]>).find(([k]) => k === 'projectId')
        return typeof entry?.[1] === 'string' ? entry[1] : undefined
      } catch {
        return undefined
      }
    },
    // En cada llamada: el tope de un proyecto que entró después también vale.
    max: (group) => registry.get(group)?.maxConcurrent,
  }
}

/** El `fetch` de un runner `offline`: nada sale a la red. */
const offlineFetch = (async (input: string | URL | Request) => {
  throw new Error(`offline: no hay red para ${typeof input === 'string' ? input : 'un request'}`)
}) as unknown as typeof fetch

interface GithubIdentity {
  auth: GithubAuth
  mode: string
  /** Con la App: cómo pedir el token de otra instalación, y cuál es la del runner. */
  app?: AppCredentials & { installationId?: number }
  /** La instalación de una identidad de una sola (el broker de un runner propio). */
  installationId?: number
}

async function githubIdentity(cfg: RunnerConfig, opts: MountOptions): Promise<GithubIdentity> {
  if (opts.testing) {
    const { app, identity } = opts.testing
    return {
      auth: { getToken: async () => 'test' },
      mode: 'test',
      ...(app ? { app } : {}),
      ...identity,
    }
  }
  if (opts.offline) return { auth: { getToken: async () => 'offline' }, mode: 'offline' }
  // Un runner propio (`app.ownInstallation` + `app.sharedRunnerUrl`) pide su token al compartido.
  const resolved = await resolveGithubAuth(process.env, cfg.app ? { broker: cfg.app } : {})
  await verifyGithubAuth(resolved)
  return {
    auth: resolved.auth,
    mode: resolved.mode,
    ...(resolved.app ? { app: resolved.app } : {}),
    ...(resolved.installationId !== undefined ? { installationId: resolved.installationId } : {}),
  }
}

/** El cliente del runner y, a partir de él, el de cada instalación de la App: cada ámbito actúa
 *  con el token de la suya (`github/InstallationClients.ts`). */
function githubClients(
  identity: GithubIdentity,
  opts: MountOptions,
): { github: GithubClient; installations: InstallationClients } {
  const fetchImpl = opts.testing?.githubFetch ?? (opts.offline ? offlineFetch : undefined)
  const fetchOption = fetchImpl ? { fetchImpl } : {}
  const github = new GithubClient({ auth: identity.auth, ...fetchOption })
  const { app } = identity
  const installationId = identity.installationId ?? app?.installationId
  const installations = installationClients({
    runner: {
      client: github,
      auth: identity.auth,
      ...(installationId !== undefined ? { installationId } : {}),
    },
    ...(app ? { app: { appId: app.appId, privateKey: app.privateKey } } : {}),
    ...fetchOption,
  })
  return { github, installations }
}

/** La fuente de un proyecto: sus pipelines con `scope.projectId` y, si algún repo de su catálogo
 *  trae `prompt`, sus agentes con las notas del repo de la task al final del prompt. Sin notas en
 *  el catálogo, los prompts quedan como los escribe el YAML. */
function projectSource(project: ProjectConfig): DefinitionSource {
  const scoped = withScope(new YamlDefinitionSource({ id: project.id, ...project.source }), {
    projectId: project.id,
  })
  return project.repos.some((repo) => repo.prompt?.trim()) ? withRepoPrompts(scoped) : scoped
}

/** La App, si runner.yaml la prende (`app:`) y hay dónde guardarla (`MountOptions.app`): sus
 *  ámbitos suman y sacan su fuente de `sources` (la lista que lee el engine en cada evento). */
function mountApp(
  cfg: RunnerConfig,
  opts: MountOptions,
  parts: Pick<AppScopesOptions, 'catalogs' | 'registry'> & {
    sources: MountedSource[]
    registered: Record<string, string[]>
    /** Las ejecuciones, cuando el engine ya esté montado (los bloques las cuentan). */
    executions: () => ExecutionStore | undefined
  },
  warnings: string[],
): { app?: AppScopes; blocks?: ScopeBlocks; catalog?: ScopeCatalog } {
  if (!cfg.app || !opts.app || opts.offline) return {}
  const { sources, registered, executions, ...rest } = parts
  const validatorFor = agentConfigValidator(cfg.providers)
  const app = new AppScopes({
    ...rest,
    // Lo mismo que se valida al arrancar, para un ámbito que se prende en caliente: la config de
    // cada provider y las `taskActions` del proyecto (con las actions de su plantilla).
    validate: (pipelines, project) => {
      validateProviderConfigs(pipelines, {}, validatorFor)
      const own = project.template ? registered[templateScope(project.template)] : undefined
      assertTaskActionsRegistered(
        [project],
        { ...registered, [project.id]: own ?? registered[project.id] ?? [] },
        GLOBAL_SOURCE,
      )
    },
    templates: cfg.app.templates,
    store: opts.app.scopes,
    definitions: opts.app.definitions,
    sources: {
      add: (id, source) => {
        sources.push({ id, source })
      },
      remove: (id) => {
        const at = sources.findIndex((entry) => entry.id === id)
        if (at >= 0) sources.splice(at, 1)
      },
    },
  })
  warnings.push(...app.mountAll())
  const blocks = new ScopeBlocks({
    definitions: opts.app.definitions,
    catalogs: rest.catalogs,
    scopes: opts.app.scopes,
    validate: (pipelines) => validateProviderConfigs(pipelines, {}, validatorFor),
    pausedRuns: (sourceId) =>
      (executions()?.paused() ?? []).filter(
        (execution) => execution.toRecord().checkpoint?.sourceId === sourceId,
      ).length,
  })
  const catalog = new ScopeCatalog({
    blocks,
    catalogs: rest.catalogs,
    scopes: opts.app.scopes,
    actionNames: (template) => [
      ...(registered[GLOBAL_SOURCE] ?? []),
      ...(registered[templateScope(template)] ?? []),
    ],
    ...(opts.app.samples ? { samples: opts.app.samples } : {}),
    ...(opts.app.events ? { events: opts.app.events } : {}),
    paused: (installationId) => app.isPaused(installationId),
  })
  return { app, blocks, catalog }
}

/** Las muestras de eventos de task de los ámbitos de la App (sólo con la App montada). */
function subscribeSamples(bus: EventBus, samples: EventSamples | undefined): () => void {
  return samples ? bus.subscribe('*', recordSamples(samples)) : () => {}
}

/** Las actions de cada plantilla de la App: un scope por plantilla (`actions/loader.ts`). */
function templateActions(cfg: RunnerConfig): Record<string, string[]> {
  return Object.fromEntries(
    (cfg.app?.templates ?? []).map((template) => [template.name, template.actions]),
  )
}

/**
 * El firmante de los botones de Slack, con la clave cargada al primer uso: del ambiente o de un
 * archivo junto a la base del runner (`IA_FLOW_HOME`). Un runner que nunca publica una propuesta
 * —un test, `bun run runner`— no crea nada en disco.
 */
function lazySigner(cfg: RunnerConfig): () => ProposalSigner {
  let signer: ProposalSigner | undefined
  return () => {
    if (!signer) {
      const executions = cfg.engine.executions
      const home =
        executions?.driver === 'bun-sqlite' && executions.path
          ? dirname(executions.path)
          : runnerHome()
      signer = new ProposalSigner(loadSlackProposalKey(process.env, home))
    }
    return signer
  }
}

export async function mountRunner(cfg: RunnerConfig, opts: MountOptions): Promise<MountedRunner> {
  const warnings: string[] = []
  const identity = await githubIdentity(cfg, opts)
  const { auth, mode: githubAuthMode } = identity
  const { github, installations } = githubClients(identity, opts)
  const mcpServers: Record<string, McpServerRef> =
    opts.testing || opts.offline
      ? {}
      : await resolveMcpCatalog(cfg.mcp, auth, warnings, (id) => opts.mcpHost?.upstreamOf(id))

  const registry = new ProjectRegistry(cfg.projects)
  // Un repo habla con GitHub con la instalación del proyecto que lo tiene (en vivo).
  const repos = repoClients(
    installations,
    (owner, repo) => registry.installationOf(owner, repo),
    (owner, repo) => registry.runsAsRunner(owner, repo),
  )
  const testWorkspace = opts.testing?.workspace
  const { workspace, session } = mountWorkspace({
    ...(opts.workspaceDir ? { root: opts.workspaceDir } : {}),
    // Cada clone, fetch y push, con el token de la instalación de su repo.
    githubToken: (repo) => repos.credentialFor(repo),
    log: opts.log,
    ...(testWorkspace?.shell ? { shell: testWorkspace.shell } : {}),
    ...(testWorkspace?.cloneUrl ? { cloneUrl: testWorkspace.cloneUrl } : {}),
  })

  const projects = () => registry.list()
  const boards = createBoards(registry, github, cfg.inbox.labels.blocked, (installationId) =>
    installations.clientFor(installationId),
  )
  const slack = new SlackClient({ token: () => process.env.SLACK_BOT_TOKEN })
  const slackClickSecrets = new SlackClickSecrets()
  const services: RunnerServices = {
    github,
    githubFor: (installationId) => installations.clientFor(installationId),
    boards,
    workspace,
    session,
    // La credencial de los `git` de red de un `bash_run` con `githubAuth`: el agente publica su
    // rama. Por el repo de la task, como el clone: una pipeline global sobre la task de un ámbito
    // pushea con el token de esa instalación (T212).
    gitCredential: (repo) => repos.credentialFor(repo),
    slack,
    slackUsers: cfg.slack.users,
    assistant: new AssistantDesk(),
    // Un padre en el CLI (`type: claude-cli`) no puede tener subagentes todavía (fase 3).
    subagents: new SubagentDesk({
      nativeProviders: new Set(
        Object.entries(cfg.providers)
          .filter(([, config]) => config.type === CLAUDE_CLI_TYPE)
          .map(([id]) => id),
      ),
    }),
    // La clave de los botones: la del ambiente o una de IA_FLOW_HOME (0600), nunca en el repo.
    slackProposals: new SlackProposals({
      slack,
      users: cfg.slack.users,
      settings: cfg.slack.proposals,
      signer: lazySigner(cfg),
      clickSecrets: slackClickSecrets,
    }),
    slackClickSecrets,
    tasks: new TaskDesk(),
    userComments: new UserCommentLedger(),
    localClaims: new LocalClaims(cfg.inbox.labels.local),
    log: opts.log,
  }
  // La fuente de un ámbito arma sus actions con el GitHub de su instalación.
  const servicesOf = installationServices(services, installations)
  const actions = await loadActions(
    cfg.actions,
    projects,
    (project) => servicesOf(project?.installationId),
    BUILTIN_ACTIONS,
    templateActions(cfg),
  )
  assertTaskActionsRegistered(cfg.projects, actions.registered, GLOBAL_SOURCE)
  // Las fuentes de la config por id (la global y las de `sources.projects`): el `ref` de un
  // subagente puede ser de otra (`<fuente>/<agente>`). Se leen al armar al padre.
  const definitions = new Map<string, DefinitionSource>([
    [GLOBAL_SOURCE, new YamlDefinitionSource({ id: GLOBAL_SOURCE, ...cfg.source })],
    ...cfg.projects.map((project): [string, DefinitionSource] => [
      project.id,
      projectSource(project),
    ]),
  ])
  // `systemPrompts`: los de la config (`runner.yaml`), que cualquier agente nombra por id.
  const catalogs = {
    ...actions.catalogs,
    providers: providerRegistry,
    mcpServers,
    // `agents:` de un agente: la tool de cada subagente la arma el runner.
    subagents: (request: SubagentRequest) => services.subagents.tool(request),
    sources: { ids: () => [...definitions.keys()], get: (id: string) => definitions.get(id) },
    // Un subagente hereda de su padre sólo la variante de lectura de cada MCP.
    readOnlyMcp: readOnlyMcpOf(cfg.mcp),
    systemPrompts: cfg.systemPrompts,
    // `input:` de una salida por nombre (`question`: una pregunta con sus opciones).
    schemas: EXIT_SCHEMAS,
    // Los eventos de una task y sus campos: un `when` sobre un campo que no existe no carga.
    events: taskEventCatalog(),
    // Lo que un evento del engine hereda de la task que lo originó (`deriveEvent`).
    inheritedFields: inheritedTaskFields(),
    // Los webhooks crudos (`github.*`, `slack.*`): los publica el servidor sin catálogo.
    publishedOutside: isRawType,
    ...(cfg.engine.unknownWhenField ? { unknownWhenField: cfg.engine.unknownWhenField } : {}),
  }

  const sourceOf = (id: string) => definitions.get(id) as DefinitionSource
  const globalSource = new DefinitionPipelineSource(sourceOf(GLOBAL_SOURCE), catalogs)
  const sources: MountedSource[] = [
    { id: GLOBAL_SOURCE, source: globalSource },
    ...cfg.projects.map((project) => ({
      id: project.id,
      source: new DefinitionPipelineSource(sourceOf(project.id), catalogs),
    })),
  ]

  // Los subagentes (`agents:`) corren con el workspace, GitHub y Slack del runner.
  services.subagents.connect({
    registry: providerRegistry,
    ...(cfg.systemPrompts ? { systemPrompts: cfg.systemPrompts } : {}),
    workspace,
    session,
    githubForRepo: repos.clientFor,
    users: cfg.slack.users,
    reposOf: (sourceId) =>
      (sourceId === GLOBAL_SOURCE
        ? projects()
        : projects().filter((project) => project.id === sourceId)
      ).flatMap((project) =>
        project.repos.flatMap((repo) =>
          repo.githubOwner && repo.githubRepo ? [`${repo.githubOwner}/${repo.githubRepo}`] : [],
        ),
      ),
  })

  // Los ámbitos de la App, antes del engine: una pausa suya que se retoma al arrancar ya tiene su
  // fuente.
  let executions: ExecutionStore | undefined
  const app = mountApp(
    cfg,
    opts,
    { catalogs, registry, sources, registered: actions.registered, executions: () => executions },
    warnings,
  )

  const mounted = mountEngine(cfg.engine, {
    baseDir: cfg.dir,
    // En cada evento: las fijas y las de los ámbitos que estén prendidos ahora.
    sources: () => sources.map((entry) => entry.source),
    drivers: {
      'bun-sqlite':
        opts.testing?.storeDriver ?? (opts.offline ? memoryDriver : bunSqliteStoreDriver),
    },
    groups: projectGroups(registry),
    // Las de la fuente global, en vivo: editar `sources.capabilities` recarga sin reiniciar.
    capabilities: (name) => globalSource.capabilities[name],
    ...(opts.textClassifier ? { textClassifier: opts.textClassifier } : {}),
    whenTextExpendable: WHEN_TEXT_EXPENDABLE,
    ...(opts.dispatchJournal ? { dispatchJournal: opts.dispatchJournal } : {}),
    ...(opts.conversations ? { conversations: opts.conversations } : {}),
    // Una pipeline que esperó detrás de otra ejecución vuelve a mirar la card antes de correr.
    revalidate: revalidateTask(boards),
    // A quien comentó, una línea si su comentario no corrió (`ifRunning: skip` o `superseded`).
    // El acuse de un comentario humano: 👀 si lo recibió el agente que corre, ⏳ si espera turno.
    feedback: commentFeedback({ github: repos.clientFor, slack: services.slack, log: opts.log }),
  })
  executions = mounted.executions
  services.localClaims.connect(mounted.executions)
  // `Working = Yes` en la card mientras su ejecución corre (ver `project.yaml` → workingMarker).
  const stopWorking = mounted.executions
    ? trackWorking(
        mounted.executions,
        projects,
        (project) => installations.clientFor(project.installationId),
        boards,
        opts.log,
      )
    : () => {}
  const stopSamples = subscribeSamples(mounted.bus, app.app ? opts.app?.samples : undefined)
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
  // Con `app:`, el intake tiene que escuchar lo que necesitan los ámbitos (avisa, no falla).
  warnings.push(...checkAppIntake(cfg, () => globalSource.list()))
  const deprecated = routesDeprecation(
    sources.flatMap((entry) => entry.source.deprecations),
    cfg.dir,
  )
  if (deprecated) warnings.push(deprecated)
  for (const { source } of sources) {
    const triggers = source.unknownTriggers
    if (triggers.length > 0) warnings.push(`${source.id}: ${unknownTriggersWarning(triggers)}`)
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
    get projects() {
      return registry.list()
    },
    registry,
    ownSenders: new RegExp(cfg.engine.interrupt?.ownSenders ?? DEFAULT_OWN_SENDERS),
    github,
    githubForRepo: repos.clientFor,
    installationToken: (installationId) => installations.tokenFor(installationId),
    boards,
    githubAuthMode,
    mcpServers: Object.keys(mcpServers),
    actions: actions.registered,
    instantiateAction: actions.instantiate,
    warnings,
    services,
    ...app,
    stop: () => {
      stopSamples()
      stopWorking()
      mounted.stop()
    },
  }
}
