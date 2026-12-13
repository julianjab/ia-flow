/**
 * runner-v2 — el runner headless de ia-flow sobre `@ia-flow/agent-engine`. Lee `.config/`
 * (runner.yaml, las actions y las fuentes de cada scope), registra las actions, monta el engine y
 * levanta el servidor: no arma ni traduce eventos. Las ejecuciones viven en SQLite, así que una
 * pausa (esperar el CI) sobrevive a un reinicio.
 *
 * Modos:
 *   (nada)      verifica GitHub, resuelve MCP, carga y valida todo, y reporta. Todo es real:
 *               las actions escriben en GitHub y los agentes llaman a la Messages API.
 *   --serve     servidor de webhooks.
 *   --host      le presta su CLI `claude` a un runner: se suscribe y pide tareas (`remote:<name>`).
 *   --event     un webhook crudo desde un archivo; --replay-pr, un PR real como `opened`;
 *   --issue     un issue real con algo simulado (su card llegó a una columna, o un label).
 *
 *   bun run src/main.ts
 *   IA_FLOW_WEBHOOK_SECRET=... bun run src/main.ts --serve
 *   bun run src/main.ts --event github.issue_comment ./delivery.json
 *
 * Bun carga solo el `.env` del directorio desde el que corre (gitignoreado).
 */
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { DomainEvent } from '@ia-flow/agent-engine'
import { createLogger, type TraceJournal } from '@ia-flow/telemetry'
import { NodeShellRunner } from '@ia-flow/workspace'
import { type MountedRunner, mountRunner } from './boot.js'
import { registerVirtualModules } from './bundle/register.js'
import { parseArgs, parseIssueTarget, type RunnerArgs, USAGE } from './cli.js'
import { type GitConfigSource, openGitConfig, watchConfig } from './config/gitConfigSource.js'
import { applyRunnerEnv, loadRunnerConfig, type RunnerConfig } from './config/RunnerConfig.js'
import { defaultWorkspaceRoot, runnerHome } from './config/runnerHome.js'
import { hookSigner } from './events/hooks/hookSigner.js'
import { mountHooks } from './events/hooks/mountHooks.js'
import { recordSample, versionText } from './events/schemaVersions.js'
import { bindDevFlowCatalog } from './flows/devFlow/devFlowCatalog.js'
import { resolveGithubAuth } from './github/githubAuth.js'
import { serve } from './http/serve.js'
import { mountInbox } from './inbox/mountInbox.js'
import { listPriceUsd, pricingTable } from './inbox/pricing.js'
import { dispatchRaw, replayPullRequest, simulateIssue } from './intake/dispatch.js'
import { type McpHost, startMcpHost } from './mcp/mcpHost.js'
import { hostTelemetryIngest } from './providers/hostTelemetry.js'
import {
  hostSettings,
  type MountedHost,
  mountHost,
  SWEEP_INTERVAL_MS,
} from './providers/providerHost.js'
import { registerProviders } from './providers/providers.js'
import {
  hostResources,
  listenHosts,
  mountRemoteHosts,
  nodeHandler,
} from './providers/remoteHosts.js'
import { type ActivityStore, openActivityStore } from './storage/activityStore.js'
import { startHeartbeat } from './telemetry/heartbeat.js'
import { RunnerMetrics } from './telemetry/metrics.js'
import { machineResources } from './telemetry/resources.js'
import { startTelemetry, type Telemetry, TraceRoute } from './telemetry/telemetry.js'
import { agentDirFor, scratchRoot } from './workspace/agentDir.js'
import {
  CLOSED_PR_SWEEP_INTERVAL_MS,
  ClosedPrWorktrees,
  githubPullRequests,
} from './workspace/ClosedPrWorktrees.js'

/** Lo que el runner imprime también sale como log OTLP, con la traza activa y el scope del evento. */
const runnerLog = createLogger('ia-flow-runner-v2')

const DEFAULT_CONFIG_DIR = resolve(import.meta.dir, '../.config')

function expandHome(path: string): string {
  return path.startsWith('~') ? path.replace('~', process.env.HOME ?? '~') : path
}

function reportBoot(mounted: MountedRunner, env: ReturnType<typeof applyRunnerEnv>): void {
  console.log(`→ env: aplicado ${env.applied.join(', ') || '(nada)'}`)
  if (env.overriddenByEnv.length > 0) {
    console.log(`→ env: el ambiente pisa ${env.overriddenByEnv.join(', ')}`)
  }
  console.log(
    `→ github: ${mounted.githubAuthMode}${mounted.runnerBot ? ` como ${mounted.runnerBot}` : ''}`,
  )
  console.log(`→ mcp: ${mounted.mcpServers.join(', ') || '(ninguno conectado)'}`)
  for (const project of mounted.projects) {
    console.log(
      `→ proyecto ${project.id}: board ${mounted.boards.of(project.id).describe()}, ${project.repos.length} repos`,
    )
  }
  for (const { id, source } of mounted.sources) {
    const actions = mounted.actions[id] ?? []
    console.log(
      `→ fuente ${id}: ${source.list().length} pipelines, ${actions.length} actions en su scope${actions.length > 0 ? ` (${actions.join(', ')})` : ''}`,
    )
  }
  if (mounted.executions) {
    const { running, waiting, paused } = mounted.executions.stats
    console.log(`→ ejecuciones: ${running} corriendo, ${waiting} esperando, ${paused} pausadas`)
  }
  for (const line of mounted.warnings) console.log(`→ aviso: ${line}`)
}

/** La del bundle publicado (`scripts/package-release.ts` la fija con `--define`); desde el árbol
 *  de trabajo, `dev`. */
const VERSION = process.env.IA_FLOW_RUNNER_VERSION ?? 'dev'

/** Un número positivo de un env var, o el default. */
/** Los proyectos `catalog: dev-flow` leen sus repos de la tabla de la instalación del runner
 *  (`IA_FLOW_GITHUB_APP_INSTALLATION_ID`); sin instalación, quedan sin repos. */
function bindDevFlow(cfg: RunnerConfig, store: ActivityStore): void {
  if (!cfg.projects.some((project) => project.catalog === 'dev-flow')) return
  const installation = Number(process.env.IA_FLOW_GITHUB_APP_INSTALLATION_ID)
  if (!Number.isInteger(installation) || installation <= 0) {
    console.warn(
      '→ dev-flow: sin IA_FLOW_GITHUB_APP_INSTALLATION_ID, el flujo de desarrollo no ve repos',
    )
    return
  }
  for (const project of bindDevFlowCatalog(cfg.projects, store.devFlow, installation)) {
    console.log(`→ proyecto ${project.id}: repos del flujo de desarrollo de ${installation}`)
  }
}

function positiveInt(value: string | undefined, fallback: number): number {
  const parsed = Number(value)
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback
}

/** Cómo llegar a la traza de cada evento. */
function reportTraces(telemetry: Telemetry): void {
  if (!telemetry.endpoint) {
    console.log('→ telemetría apagada (OTEL_EXPORTER_OTLP_ENDPOINT)')
    return
  }
  for (const traceId of telemetry.traceIds) {
    console.log(`→ traza ${traceId}: Grafana → Explore → Tempo`)
  }
}

/** El servidor de webhooks. Un servidor no termina solo: al salir cierra la base y exporta lo
 *  pendiente. */
async function startServing(
  mounted: MountedRunner,
  cfg: RunnerConfig,
  telemetry: Telemetry,
  store: ActivityStore,
  mcpHost: McpHost | undefined,
  log: (line: string) => void,
): Promise<void> {
  registerProviders(cfg.providers, {
    cwd: agentDirFor(mounted.services.session, scratchRoot(process.env.WORKSPACE_DIR)),
    log,
  })
  // `GET /metrics`: de lo mismo que se anota en la base, lo del runner y lo de sus hosts.
  const prices = pricingTable(cfg.pricing)
  const metrics = new RunnerMetrics(
    (usage) => listPriceUsd(prices, usage),
    () => mounted.engine.executions?.stats ?? { running: 0, waiting: 0, paused: 0 },
  )
  const journal: TraceJournal = {
    write: (record) => {
      store.writeTrace(record)
      metrics.observe(record)
    },
  }
  route.to(journal)
  // Los hosts que se suscriben (`remote:<name>`), en el mismo puerto que los webhooks — y su
  // telemetría, que se anota y reexporta como la del runner.
  const hosts = mountRemoteHosts(hostIngest(journal))
  const inbox = mountInbox(mounted, cfg, store, {
    version: VERSION,
    log,
    resources: () => ({
      runner: machineResources({
        diskPath: runnerHome(),
        worktreesRoot: process.env.WORKSPACE_DIR || defaultWorkspaceRoot(),
      }),
      hosts: hostResources(hosts.list()),
    }),
  })
  const hostsApi = nodeHandler((req) => hosts.fetch(req))
  const stopClosedPrSweep = sweepClosedPrWorktrees(mounted, log)
  const stopHeartbeat = startHeartbeat(
    () => mounted.engine.executions?.stats ?? { running: 0, waiting: 0, paused: 0 },
  )
  // Cada muestra puede abrir una versión del esquema de su tipo: un campo que aparece o que ya no
  // viene en ninguna de las últimas. Al log van las rutas, nunca el payload.
  const sample = (event: DomainEvent<any>) => {
    const next = recordSample(store.samples, store.schemas, event)
    if (next) runnerLog.info(`esquema de ${event.type}: ${versionText(next)}`)
  }
  const serveLog = (line: string) => {
    console.log(line)
    runnerLog.info(line)
  }
  const hooks = mountHooks({
    installation: Number(process.env.IA_FLOW_GITHUB_APP_INSTALLATION_ID),
    engine: mounted.engine,
    sources: store.hooks,
    sample,
    log: serveLog,
  })
  await serve(mounted, {
    // `applyRunnerEnv` ya volcó settings.port a este env var.
    port: positiveInt(process.env.IA_FLOW_SERVER_PORT, 3001),
    secret: process.env.IA_FLOW_WEBHOOK_SECRET,
    log: serveLog,
    // Sin `SLACK_APP_TOKEN` no se levanta el ingreso de Slack.
    slack: {
      appToken: () => process.env.SLACK_APP_TOKEN,
      log: (line) => {
        console.log(line)
        runnerLog.info(line)
      },
    },
    api: {
      handle: async (req, res) =>
        (await mcpHost?.handle(req, res)) ||
        (await hostsApi.handle(req, res)) ||
        inbox.api.handle(req, res),
    },
    metrics: () => metrics.render(),
    // Un webhook no frena a nadie: la bandeja se relee en segundo plano y avisa si cambió.
    onDelivery: (delivery) => inbox.delivered(delivery),
    ...(hooks ? { hooks } : {}),
    onSample: sample,
    onIgnored: (event, reason) => store.ignored(event, reason),
  })
  // Lo que se retoma tras un reinicio queda vencido: que corra ya, con los providers registrados
  // — no en el primer tick, y nunca en una validación o un evento suelto. Recién con el servidor
  // escuchando: un MCP `hosted` lo sirve este proceso, y Anthropic llega a él por la URL pública;
  // antes de `serve`, la primera vuelta del agente retomado daba 400 (subscriptions#1774).
  mounted.engine.tick()
  if (!process.env.IA_FLOW_API_TOKEN?.trim()) {
    console.log('→ aviso: sin IA_FLOW_API_TOKEN la API de la web responde 503')
  }
  if (!process.env.IA_FLOW_HOST_TOKEN?.trim()) {
    console.log('→ aviso: sin IA_FLOW_HOST_TOKEN ningún host se puede suscribir (remote:*)')
  }
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, () => {
      stopHeartbeat()
      stopClosedPrSweep()
      mcpHost?.close()
      hosts.close()
      inbox.close()
      mounted.stop()
      store.close()
      void telemetry.shutdown().finally(() => process.exit(0))
    })
  }
}

/**
 * Los worktrees del runner cuyo PR ya se cerró (`ClosedPrWorktrees`): al arrancar y cada tanto. Sin
 * `busy`: tras el cierre del PR nada corre sobre el worktree de su task, y el margen
 * (`CLOSED_PR_GRACE_MS`) cubre lo que el merge mismo dispara.
 */
function sweepClosedPrWorktrees(mounted: MountedRunner, log: (line: string) => void): () => void {
  const closedPrs = new ClosedPrWorktrees({
    shell: new NodeShellRunner(),
    workspace: mounted.services.workspace,
    reposBase: join(process.env.WORKSPACE_DIR || defaultWorkspaceRoot(), 'repos'),
    pullRequests: githubPullRequests(mounted.services.github),
    log: { info: log, warn: log },
  })
  const sweep = () => {
    closedPrs.sweep().catch((err: unknown) => runnerLog.warn(`limpieza de PRs cerrados: ${err}`))
  }
  sweep()
  const timer = setInterval(sweep, CLOSED_PR_SWEEP_INTERVAL_MS)
  timer.unref()
  return () => clearInterval(timer)
}

/** El host: se suscribe al runner y toma tareas hasta que lo apaguen. Sin servidor propio. */
function startHosting(
  { client, settings, githubAuthMode, worktrees, closedPrs }: MountedHost,
  telemetry: Telemetry,
): void {
  console.log(`→ github: ${githubAuthMode}`)
  console.log(
    `→ host ${settings.name}: corre con ${settings.provider} para ${settings.runner} (hasta ${settings.maxConcurrent} a la vez${settings.accepts.length > 0 ? `, ${settings.accepts.length} condiciones` : ''})`,
  )
  // El respaldo de lo que `end` dejó en disco (y lo de un host que se cayó): al arrancar y cada
  // tanto.
  const sweep = () => {
    worktrees.sweep().catch((err: unknown) => runnerLog.warn(`limpieza de worktrees: ${err}`))
  }
  sweep()
  setInterval(sweep, SWEEP_INTERVAL_MS).unref()
  // Lo de un PR ya cerrado, más seguido: el merge libera el disco sin esperar al barrido grande.
  const sweepClosedPrs = () => {
    closedPrs.sweep().catch((err: unknown) => runnerLog.warn(`limpieza de PRs cerrados: ${err}`))
  }
  sweepClosedPrs()
  setInterval(sweepClosedPrs, CLOSED_PR_SWEEP_INTERVAL_MS).unref()
  client.start()
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, () => {
      void client
        .stop()
        .then(() => telemetry.shutdown())
        .finally(() => process.exit(0))
    })
  }
}

/** Un webhook crudo: `--event` (desde un archivo), `--replay-pr` (un PR real, como `opened`) o
 *  `--issue` (un issue real con algo simulado). */
async function dispatchOne(
  mounted: MountedRunner,
  cfg: RunnerConfig,
  args: RunnerArgs,
  telemetry: Telemetry,
  log: (line: string) => void,
): Promise<void> {
  registerProviders(cfg.providers, {
    cwd: agentDirFor(mounted.services.session, scratchRoot(process.env.WORKSPACE_DIR)),
    log,
  })
  // Un agente con `remote:*` necesita que sus hosts lo alcancen también en un evento suelto.
  const hosts = process.env.IA_FLOW_HOST_TOKEN?.trim()
    ? mountRemoteHosts(hostIngest(route))
    : undefined
  const server = hosts
    ? await listenHosts(hosts, positiveInt(process.env.IA_FLOW_SERVER_PORT, 3001), log)
    : undefined
  try {
    if (args.replayPr) {
      const target = parseIssueTarget(args.replayPr)
      if (!target)
        throw new Error(`--replay-pr: "${args.replayPr}" no es <owner>/<repo>#<n>\n\n${USAGE}`)
      await replayPullRequest(mounted, target, log)
    } else if (args.issue) {
      // `parseArgs` ya validó la forma: acá sólo se separa.
      const target = parseIssueTarget(args.issue.ref)
      if (!target) throw new Error(`--issue: "${args.issue.ref}" no es <owner>/<repo>#<n>`)
      await simulateIssue(mounted, target, args.issue.change, args.issue.as, log)
    } else if (args.event) {
      const payload = JSON.parse(readFileSync(args.event.payloadPath, 'utf8')) as Record<
        string,
        unknown
      >
      await dispatchRaw(mounted, { event: args.event.type.slice('github.'.length), payload }, log)
    }
  } finally {
    hosts?.close()
    server?.close()
    reportTraces(telemetry)
  }
}

let telemetry: Telemetry | undefined
/** A dónde van los registros de una ejecución de ESTE proceso (la base, en `--serve`). */
const route = new TraceRoute()

/** La telemetría que exportan los hosts: a `journal`, y reexportada al collector del runner. */
function hostIngest(journal: TraceJournal) {
  return hostTelemetryIngest(journal, {
    ...(process.env.OTEL_EXPORTER_OTLP_ENDPOINT
      ? { endpoint: process.env.OTEL_EXPORTER_OTLP_ENDPOINT }
      : {}),
    ...(process.env.OTEL_EXPORTER_OTLP_HEADERS
      ? { headers: process.env.OTEL_EXPORTER_OTLP_HEADERS }
      : {}),
  })
}

/** Un token de la identidad de GitHub del ambiente, si hay. */
async function githubToken(): Promise<string | undefined> {
  try {
    return await (await resolveGithubAuth(process.env)).auth.getToken()
  } catch {
    return undefined
  }
}

/** De dónde sale la config: `--config`, un repo (`IA_FLOW_CONFIG_REPO`) o `RUNNER_CONFIG`. */
async function resolveConfig(
  args: RunnerArgs,
): Promise<{ configPath: string; gitSource: GitConfigSource | undefined }> {
  // El clon usa la identidad de GitHub del ambiente (la de `runner.yaml` todavía no se leyó).
  const gitSource = args.config
    ? undefined
    : await openGitConfig(process.env, runnerHome(), githubToken)
  if (gitSource) return { configPath: gitSource.configPath(), gitSource }
  const path =
    args.config ?? process.env.RUNNER_CONFIG ?? process.env.RUNNER_CONFIG_DIR ?? DEFAULT_CONFIG_DIR
  return { configPath: expandHome(path), gitSource }
}

async function main(): Promise<'serving' | 'done'> {
  // Antes de cargar la config: sus actions resuelven `@ia-flow/*` y `zod` por acá, vivan donde vivan.
  registerVirtualModules()
  const args = parseArgs(process.argv.slice(2))
  // El runner.yaml a correr, o su carpeta. RUNNER_CONFIG_DIR queda como alias (el Dockerfile de un
  // deploy lo fija a la carpeta que hornea).
  // O de un repo (`IA_FLOW_CONFIG_REPO`): se clona antes de cargarla y se vigila al servir.
  const { configPath, gitSource } = await resolveConfig(args)
  const cfg = loadRunnerConfig(configPath)
  const envReport = applyRunnerEnv(cfg)
  // Después de la config: `telemetry:` de runner.yaml ya está en las `OTEL_*`. Un host le manda
  // su telemetría al runner al que presta.
  const host = args.host ? hostSettings(cfg) : undefined
  const started = startTelemetry(
    VERSION,
    route,
    host ? { name: host.name, runner: host.runner, token: host.token } : undefined,
  )
  telemetry = started
  const log = (line: string) => {
    console.log(`  ${line}`)
    runnerLog.info(line)
  }
  if (args.host) {
    console.log(`→ config: ${cfg.runnerPath} — host`)
    const mountedHost = await mountHost(cfg, {
      ...(process.env.WORKSPACE_DIR ? { workspaceDir: process.env.WORKSPACE_DIR } : {}),
      log,
    })
    startHosting(mountedHost, started)
    return 'serving'
  }

  // La memoria de lo que pasa (bandeja, asistente).
  const store = openActivityStore(cfg)
  route.to({ write: (record) => store.writeTrace(record) })
  bindDevFlow(cfg, store)
  console.log(
    `→ config: ${cfg.runnerPath} — ${cfg.projects.length} proyecto(s), ${cfg.repos.length} repos, ${cfg.mcp.length} mcp`,
  )

  // Los MCP propios arrancan antes que el catálogo: el que los nombra (`hosted`) los prueba vivos.
  const mcpHost =
    args.serve && Object.keys(cfg.mcpHost).length > 0
      ? await startMcpHost(cfg.mcpHost, { log })
      : undefined
  await mcpHost?.ready()

  const mounted = await mountRunner(cfg, {
    workspaceDir: process.env.WORKSPACE_DIR,
    log,
    dispatchJournal: store.dispatchJournal,
    canvas: store.canvas,
    signer: hookSigner(store.hooks),
    originCost: (originId) => store.activity.originCost(originId),
    ...(mcpHost ? { mcpHost } : {}),
  })
  reportBoot(mounted, envReport)

  if (args.serve) {
    await startServing(mounted, cfg, started, store, mcpHost, log)
    if (gitSource) watchConfig(gitSource, process.env, log)
    return 'serving'
  }
  try {
    if (args.replayPr || args.event || args.issue)
      await dispatchOne(mounted, cfg, args, started, log)
    return 'done'
  } finally {
    mounted.stop()
    store.close()
  }
}

main()
  .then(async (outcome) => {
    // El servidor sigue vivo (y exporta en batch); una corrida de CLI exporta y termina.
    if (outcome !== 'serving') await telemetry?.shutdown()
  })
  .catch(async (err) => {
    console.error(err instanceof Error ? err.message : err)
    await telemetry?.shutdown()
    process.exit(1)
  })
