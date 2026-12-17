/**
 * `--host`: esta máquina corre agentes para un runner (`@ia-flow/provider-remote`). Se suscribe a
 * él y le pide tareas por long-poll — todas las conexiones salen de acá, así que no necesita puerto
 * ni URL pública. Del otro lado aparece como `remote:<name>`.
 *
 * Cada tarea es la corrida de un agente, y se corre con el provider de ESTE runner.yaml
 * (`host.provider`: el CLI `claude`, la Messages API…) exactamente como el runner corre el suyo:
 * `provider.run(ctx)` sobre el worktree de esta máquina (armado desde el evento que viaja con la
 * tarea). Del runner vienen las tools del engine (`submit_*`, GitHub…: se llaman allá), la bandeja,
 * la conversación a retomar; acá se rearman las de workspace (`fs_*`, `bash_run`), si el provider
 * las usa. El resultado vuelve al runner.
 *
 * Un host no despacha: monta sólo su identidad de GitHub (para clonar), su workspace y su
 * provider. Ni engine, ni fuentes, ni base de ejecuciones, ni la marca Working.
 */

import { join } from 'node:path'
import {
  EventBus,
  type PipelineExecutionContext,
  type Provider,
  type Tool,
} from '@ia-flow/agent-engine'
import { GithubClient } from '@ia-flow/github-api'
import {
  CLOSED_BY_RUNNER,
  HostClient,
  type HostTask,
  RunnerLink,
  type RunResult,
  type TaskRunner,
  type WorkspaceToolSpec,
} from '@ia-flow/provider-remote'
import type { RunEnding } from '@ia-flow/provider-shared'
import { describePublish, NodeShellRunner, type WorkspaceSession } from '@ia-flow/workspace'
import {
  HOST_WORKSPACE_TOOLS,
  type WorkspaceToolDeps,
  workspaceTool,
} from '../actions/builtin/workspace.js'
import type { RunnerConfig } from '../config/RunnerConfig.js'
import { defaultHostWorkspaceRoot } from '../config/runnerHome.js'
import { resolveGithubAuth, verifyGithubAuth } from '../github/githubAuth.js'
import { machineResources } from '../telemetry/resources.js'
import { ClosedPrWorktrees, githubPullRequests } from '../workspace/ClosedPrWorktrees.js'
import { HostWorktrees } from '../workspace/HostWorktrees.js'
import { mountWorkspace } from '../workspace/mountWorkspace.js'
import { apiConfigTranslator } from './hostApiConfig.js'
import { cliConfigGuard } from './hostCliConfig.js'
import {
  ANTHROPIC_PROVIDER,
  CLAUDE_CLI_TYPE,
  createProvider,
  providerIds,
  providerTypeOf,
} from './providers.js'

export interface HostSettings {
  name: string
  runner: string
  token: string
  /** Cómo presenta `token`: el bearer compartido o (`GitHub`) su identidad de GitHub. */
  authScheme: 'Bearer' | 'GitHub'
  maxConcurrent: number
  accepts: NonNullable<RunnerConfig['host']['accepts']>
  /** El id del provider con que corre las tareas (de `providers`). */
  provider: string
  /** Su tipo (`claude-cli`, `anthropic-api`): lo declara al suscribirse. */
  providerType?: string
}

/** Qué presta y a quién, de `host:` y `providers:` de su runner.yaml, más el ambiente (gana). */
export function hostSettings(cfg: RunnerConfig, env = process.env): HostSettings {
  const name = env.IA_FLOW_HOST_NAME?.trim() || cfg.host.name
  const runner = env.IA_FLOW_HOST_RUNNER_URL?.trim() || cfg.host.runner
  const github = cfg.host.auth === 'github'
  const provider = hostProvider(cfg)
  const providerType = providerTypeOf(cfg.providers, provider)
  // Con `auth: github`, un token de GitHub sólo para esto: el runner le pregunta a GitHub quién es
  // (`read:user`, `read:org`) y rechaza uno con más scopes. Nunca GITHUB_TOKEN: el de clonar suele
  // traer `repo`.
  const token = github ? env.IA_FLOW_HOST_GITHUB_TOKEN?.trim() : env.IA_FLOW_HOST_TOKEN?.trim()
  const missing = [
    !name && 'host.name (o IA_FLOW_HOST_NAME)',
    !runner && 'host.runner (o IA_FLOW_HOST_RUNNER_URL)',
    !token &&
      (github
        ? 'IA_FLOW_HOST_GITHUB_TOKEN (un token de GitHub con sólo read:user y read:org)'
        : 'IA_FLOW_HOST_TOKEN (el token de hosts del runner)'),
  ].filter(Boolean)
  if (missing.length > 0) throw new Error(`--host necesita ${missing.join(', ')}`)
  return {
    name: name as string,
    runner: runner as string,
    token: token as string,
    authScheme: github ? 'GitHub' : 'Bearer',
    maxConcurrent: cfg.host.maxConcurrent ?? 1,
    accepts: cfg.host.accepts ?? [],
    provider,
    ...(providerType ? { providerType } : {}),
  }
}

/** Saca de `env` las credenciales de hosts (`IA_FLOW_HOST_*`). */
export function scrubHostSecrets(env: NodeJS.ProcessEnv = process.env): void {
  for (const name of Object.keys(env)) {
    if (name.startsWith('IA_FLOW_HOST_')) delete env[name]
  }
}

/** El provider del host: el que nombra `host.provider`, o la única entrada `type: claude-cli`. */
function hostProvider(cfg: RunnerConfig): string {
  const known = providerIds(cfg.providers)
  if (cfg.host.provider) {
    if (!known.includes(cfg.host.provider)) {
      throw new Error(
        `host.provider: "${cfg.host.provider}" no está en providers (hay: ${known.join(', ')})`,
      )
    }
    return cfg.host.provider
  }
  const clis = Object.entries(cfg.providers).filter(([, config]) => config.type === CLAUDE_CLI_TYPE)
  const [only] = clis
  if (clis.length === 1 && only) return only[0]
  throw new Error(
    `--host: nombrá con qué provider corre en host.provider (hay: ${known.join(', ')})`,
  )
}

export interface MountedHost {
  client: HostClient
  settings: HostSettings
  githubAuthMode: string
  /** El worktree de cada corrida, y el respaldo que barre lo que quedó (`sweep`). */
  worktrees: HostWorktrees
  /** Lo que quedó en disco de un PR que ya se cerró: worktree, carriles y branch local. */
  closedPrs: ClosedPrWorktrees
}

/** Cada cuánto barre los worktrees que quedaron en disco (además de al arrancar). */
export const SWEEP_INTERVAL_MS = 6 * 60 * 60_000

/** Lo que un host necesita, y nada más (ver arriba). */
export async function mountHost(
  cfg: RunnerConfig,
  opts: { workspaceDir?: string; log: (line: string) => void },
): Promise<MountedHost> {
  const settings = hostSettings(cfg)
  // Leídas: fuera del ambiente del proceso, para que no las herede nada de lo que el host lance
  // (el CLI, sus hooks, lo que corra el agente). El `HostClient` se queda con su copia y se
  // resuscribe con ella; un reinicio del proceso las vuelve a leer del ambiente del contenedor.
  scrubHostSecrets()
  const github = await resolveGithubAuth()
  await verifyGithubAuth(github)
  // Una raíz propia (no la del runner): en una máquina con los dos, la misma task tendría el mismo
  // path y el host podría borrarle al runner un worktree en uso.
  const root = opts.workspaceDir ?? defaultHostWorkspaceRoot()
  const { session, workspace } = mountWorkspace({
    root,
    githubToken: () => github.auth.getToken(),
    log: opts.log,
  })
  // Por el log del runner (consola + OTLP): sin esto, lo que el host borra o deja no se ve en
  // los logs del pod.
  const log = { info: opts.log, warn: opts.log, error: opts.log }
  const shell = new NodeShellRunner()
  const worktrees = new HostWorktrees({
    shell,
    workspace,
    log,
    // Lo que armó el host: sólo eso se borra.
    ledgerPath: join(root, 'host-worktrees.json'),
  })
  const closedPrs = new ClosedPrWorktrees({
    shell,
    workspace,
    reposBase: join(root, 'repos'),
    pullRequests: githubPullRequests(new GithubClient({ auth: github.auth })),
    busy: (path) => worktrees.isBusy(path),
    log,
  })
  const provider = createProvider(settings.provider, cfg.providers, {
    cwd: (ctx) => session.dirFor(ctx),
    log: opts.log,
  })
  // Se arma antes de suscribirse: una config del provider mal escrita no arranca.
  const run = hostTaskRunner(cfg, settings, {
    provider,
    session,
    gitCredential: () => github.auth.getToken(),
    log: opts.log,
    worktrees,
  })
  const client = new HostClient({
    runnerUrl: settings.runner,
    token: settings.token,
    authScheme: settings.authScheme,
    ...(settings.providerType ? { providerType: settings.providerType } : {}),
    name: settings.name,
    maxConcurrent: settings.maxConcurrent,
    accepts: settings.accepts,
    // La memoria, el disco de sus worktrees y cuántos hay: el runner los muestra con este host.
    stats: () => machineResources({ diskPath: root, worktreesRoot: root }),
    run,
  })
  return { client, settings, githubAuthMode: github.mode, worktrees, closedPrs }
}

/** Las corridas del host con su provider: con la Messages API, el `providerConfig` que viaja
 *  (escrito para el CLI) se traduce (`hostApiConfig.ts`); con claude-cli, tal cual. */
export function hostTaskRunner(
  cfg: RunnerConfig,
  /** Con qué corre y cómo se suscribe (de `hostSettings`): con identidad de GitHub es la máquina de
   *  una persona, y el CLI parte de los límites cerrados (`hostCliConfig.ts`). */
  host: Pick<HostSettings, 'provider' | 'authScheme'>,
  deps: Omit<Parameters<typeof providerTaskRunner>[0], 'providerConfig'>,
): TaskRunner {
  const providerId = host.provider
  const identity = host.authScheme === 'GitHub'
  if (providerId === ANTHROPIC_PROVIDER) {
    const adapt = apiConfigTranslator(cfg.providers[ANTHROPIC_PROVIDER], deps.log)
    return providerTaskRunner({ ...deps, providerConfig: adapt })
  }
  const guard = cliConfigGuard(cfg.providers[providerId], identity)
  return providerTaskRunner({ ...deps, providerConfig: guard })
}

/**
 * Una tarea del runner, corrida con `provider` como la correría el runner: su `ProviderRunContext`
 * armado con lo que viajó, el worktree de la task en este disco, las tools del engine contra el
 * runner y las de workspace rearmadas acá (si el provider no trae las suyas). Devuelve lo que dio
 * el provider; si el runner la cierra (`signal`), el provider se corta.
 */
export function providerTaskRunner(opts: {
  provider: Provider
  session: WorkspaceSession
  gitCredential: WorkspaceToolDeps['gitCredential']
  log: (line: string) => void
  /** Quién arma el worktree de cada corrida y lo borra al terminar (`HostWorktrees`). Sin él, el
   *  worktree queda en disco. */
  worktrees?: Pick<HostWorktrees, 'begin' | 'end' | 'adopt'>
  fetchImpl?: typeof fetch
  /** Cómo se adapta el `providerConfig` que viajó al provider de este host (ver
   *  `hostApiConfig.ts`). Sin esto, tal cual. */
  providerConfig?: (raw: Record<string, unknown>, agentId: string) => Record<string, unknown>
}): TaskRunner {
  const adapt = opts.providerConfig ?? ((raw: Record<string, unknown>) => raw)
  return async (task, runner, signal): Promise<RunResult> => {
    const ctx = contextOf(task)
    const prepare = () => opts.session.dirFor(ctx)
    const cwd = opts.worktrees ? await opts.worktrees.begin(prepare) : await prepare()
    if (opts.worktrees && ctx.lane) {
      // El carril cuelga del worktree de la task, que `prepare` también armó: es del host.
      const { target, repoBasePath } = await opts.session.prepare(ctx)
      opts.worktrees.adopt(opts.session.manager.worktreePath(target.task, repoBasePath))
    }
    const prompt = await promptWithNotice(task.prompt, opts.session, ctx)
    const link = new RunnerLink({
      task,
      base: runner.base,
      mcpAuth: runner.mcpAuth,
      ...(opts.fetchImpl ? { fetchImpl: opts.fetchImpl } : {}),
    })
    link.start()
    try {
      const tools = [
        ...link.tools(),
        ...(opts.provider.workspace === 'native'
          ? []
          : workspaceTools(task.workspaceTools, ctx, {
              session: opts.session,
              gitCredential: opts.gitCredential,
            })),
      ]
      const output = await opts.provider.run({
        agentId: task.agentId,
        prompt,
        systemPrompts: task.systemPrompts,
        variables: task.variables,
        providerConfig: adapt(task.providerConfig, task.agentId),
        mcpServers: link.mcpServers(),
        tools,
        ctx,
        inbox: () => link.inbox(),
        saveConversation: (conversation) => link.saveConversation(conversation),
        onText: (delta) => link.onText(delta),
        ...(task.resume ? { resume: task.resume } : {}),
        signal,
      })
      opts.log(`${task.agentId}: ${opts.provider.id} terminó (${output.outcome})`)
      return { status: 'output', output }
    } finally {
      await link.stop()
      // Cómo cerró el modelo, si llamó una tool terminal; cortada por el runner, no cerró.
      const ending = signal.reason === CLOSED_BY_RUNNER ? undefined : link.ending
      // Antes de devolverle el resultado al runner, que con él corre `ensure_pull_request`.
      await publishOnEnd(opts.session, ctx, ending, opts.log, link.yielded)
      await opts.worktrees?.end(cwd, ending)
    }
  }
}

/**
 * Lo que el agente commiteó y no pudo pushear (el MCP de GitHub sin auth: tienda-web
 * #4392) se publica al cerrar la corrida, con la credencial del host: el worktree vive acá, así que
 * el `publish_branch` de la ruta, que corre en el runner, no lo alcanza. Sólo la corrida de la
 * task —un carril (un reviewer en paralelo) no escribe la branch— y sólo si cerró (`done` o
 * `failed`): una pausa sigue trabajando, y una cortada por el runner no terminó.
 *
 * Si cedió porque lo interrumpieron (`yielded`), antes commitea lo que dejó sin commitear como
 * trabajo a medias (`commitWip`): lo que llevaba no se pierde aunque no lo haya publicado él.
 */
const PUBLISH_TIMEOUT_MS = 60_000
/** En el host no se sabe el motivo de la interrupción: el commit sólo dice que fue una. */
const YIELD_WIP_MESSAGE = 'wip: interrumpido, cedió su turno'

async function publishOnEnd(
  session: WorkspaceSession,
  ctx: PipelineExecutionContext,
  ending: RunEnding | undefined,
  log: (line: string) => void,
  yielded = false,
): Promise<void> {
  if (ctx.lane || (ending !== 'done' && ending !== 'failed')) return
  try {
    const pending = session.prepared(ctx)
    if (!pending) return
    const { path, branch } = await pending
    if (yielded && (await session.manager.commitWip(path, branch, YIELD_WIP_MESSAGE))) {
      log(`${branch}: commiteé lo que quedó sin commitear ("${YIELD_WIP_MESSAGE}")`)
    }
    // Un push colgado no retiene el cierre: el resultado de la corrida le hace falta al runner.
    let stop = () => {}
    const result = await Promise.race([
      session.manager.publishBranch(path, branch),
      new Promise<undefined>((resolve) => {
        const timer = setTimeout(resolve, PUBLISH_TIMEOUT_MS)
        stop = () => clearTimeout(timer)
      }),
    ]).finally(() => stop())
    if (!result) log(`${branch}: no publiqué, git tardó más de ${PUBLISH_TIMEOUT_MS / 1000} s`)
    else if (
      result.status === 'pushed' ||
      result.status === 'diverged' ||
      result.status === 'failed'
    )
      log(`${branch}: ${describePublish(branch, result)}`)
  } catch (err) {
    log(
      `no pude publicar la branch de la corrida: ${err instanceof Error ? err.message : String(err)}`,
    )
  }
}

/** El worktree se arma antes de arrancar: lo que el agente tiene que saber de sus dependencias va
 *  al final del prompt (con la API en el runner, en la primera tool de disco). */
async function promptWithNotice(
  prompt: string,
  session: WorkspaceSession,
  ctx: PipelineExecutionContext,
): Promise<string> {
  const notice = await session.takeNotice(ctx)
  return notice ? `${prompt}\n\n${notice}` : prompt
}

/** Las tools de workspace del agente, rearmadas sobre el worktree de esta máquina. Una que el host
 *  no sabe rearmar (`run_agent`, una propia de un deploy) le contesta al modelo por qué no está. */
function workspaceTools(
  specs: WorkspaceToolSpec[],
  ctx: PipelineExecutionContext,
  deps: WorkspaceToolDeps,
): Tool[] {
  return specs.map(({ name, origin }) => {
    if (HOST_WORKSPACE_TOOLS.has(origin.action)) {
      const action = workspaceTool(origin.action, origin.options, deps)
      return action.asTool(ctx)
    }
    return unavailable(
      name,
      `${name} no corre en un host remoto (sólo ${[...HOST_WORKSPACE_TOOLS].join(', ')})`,
    )
  })
}

function unavailable(name: string, why: string): Tool {
  return {
    name,
    description: why,
    inputSchema: { type: 'object', properties: {} },
    workspace: true,
    handler: () => {
      throw new Error(why)
    },
  }
}

/** Lo que el workspace necesita de la corrida: su evento (de él sale el worktree). */
function contextOf(task: HostTask): PipelineExecutionContext {
  return {
    event: {
      id: task.event.id,
      type: task.event.type,
      payload: task.event.payload as Record<string, unknown>,
      ...(task.event.scope ? { scope: task.event.scope } : {}),
      occurredAt: task.event.occurredAt,
      depth: 0,
    },
    steps: {},
    bus: new EventBus(),
    pipelineId: 'remote',
    ...(task.lane ? { lane: task.lane } : {}),
  }
}
