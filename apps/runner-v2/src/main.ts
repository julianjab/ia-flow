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
import { hostMcpCliNotice } from '@ia-flow/provider-anthropic-cli'
import { createLogger, type TraceJournal } from '@ia-flow/telemetry'
import { NodeShellRunner } from '@ia-flow/workspace'
import type { AppLoginConfig } from './app/GithubUserApi.js'
import { OwnRunnerClient } from './app/OwnRunnerClient.js'
import { OwnRunners } from './app/OwnRunners.js'
import { type MountedRunner, type MountOptions, mountRunner } from './boot.js'
import { registerVirtualModules } from './bundle/register.js'
import { parseArgs, parseIssueTarget, type RunnerArgs, USAGE } from './cli.js'
import { applyRunnerEnv, loadRunnerConfig, type RunnerConfig } from './config/RunnerConfig.js'
import { defaultWorkspaceRoot, runnerHome } from './config/runnerHome.js'
import { withImplicitFlows } from './engine/implicitFlows.js'
import { serve } from './http/serve.js'
import { mountInbox } from './inbox/mountInbox.js'
import { listPriceUsd, pricingTable } from './inbox/pricing.js'
import { dispatchRaw, replayPullRequest, simulateIssue } from './intake/dispatch.js'
import { type McpHost, startMcpHost } from './mcp/mcpHost.js'
import {
  claudeVersion,
  hostUsesHostMcp,
  personalHostMcpWarning,
} from './providers/hostMcpWarning.js'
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
import { runReplay } from './replay/runReplay.js'
import { type ActivityStore, databasePath, openActivityStore } from './storage/activityStore.js'
import { startPruning } from './storage/pruneScheduler.js'
import { type AppStore, openAppStore } from './storage/SqliteAppScopes.js'
import { aesGcmSealer, type SecretSealer, secretsKey } from './storage/secretSealer.js'
import { startHeartbeat } from './telemetry/heartbeat.js'
import { RunnerMetrics } from './telemetry/metrics.js'
import { machineResources } from './telemetry/resources.js'
import { startTelemetry, type Telemetry, TraceRoute } from './telemetry/telemetry.js'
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
  console.log(`→ github: ${mounted.githubAuthMode}`)
  console.log(`→ mcp: ${mounted.mcpServers.join(', ') || '(ninguno conectado)'}`)
  for (const project of mounted.projects) {
    console.log(
      `→ proyecto ${project.id}: board ${mounted.boards.of(project.id).describe()}, ${project.repos.length} repos`,
    )
  }
  for (const { id, source } of mounted.sources) {
    const actions = mounted.actions[id] ?? []
    const listed = withImplicitFlows(source)
    const flows = listed.filter((entry) => entry.implicit).map((entry) => entry.pipeline.id)
    console.log(
      `→ fuente ${id}: ${listed.length - flows.length} pipelines, ${actions.length} actions en su scope${actions.length > 0 ? ` (${actions.join(', ')})` : ''}`,
    )
    if (flows.length > 0) console.log(`  flujos implícitos (${flows.length}): ${flows.join(', ')}`)
  }
  if (mounted.executions) {
    const { running, waiting, paused } = mounted.executions.stats
    console.log(`→ ejecuciones: ${running} corriendo, ${waiting} esperando, ${paused} pausadas`)
  }
  for (const line of mounted.warnings) console.log(`→ aviso: ${line}`)
}

/**
 * Con qué se cifran los secretos de los runners propios (T220): `IA_FLOW_APP_SECRETS_KEY` (32 bytes
 * en base64) y, al rotar, la anterior en `IA_FLOW_APP_SECRETS_KEY_PREVIOUS` (sólo descifra). Sin
 * la actual, ninguno; una anterior sola es un error de configuración.
 */
function sealerFromEnv(): SecretSealer | undefined {
  const current = process.env.IA_FLOW_APP_SECRETS_KEY?.trim()
  const previous = process.env.IA_FLOW_APP_SECRETS_KEY_PREVIOUS?.trim()
  if (!current) {
    if (previous) throw new Error('IA_FLOW_APP_SECRETS_KEY_PREVIOUS sin IA_FLOW_APP_SECRETS_KEY')
    return undefined
  }
  return aesGcmSealer({
    current: secretsKey(current, 'IA_FLOW_APP_SECRETS_KEY'),
    ...(previous ? { previous: secretsKey(previous, 'IA_FLOW_APP_SECRETS_KEY_PREVIOUS') } : {}),
  })
}

/** La parte de la App de la base del runner, sólo si runner.yaml la prende (`app:`). */
function openApp(cfg: RunnerConfig): AppStore | undefined {
  if (!cfg.app) return undefined
  const sealer = sealerFromEnv()
  if (!sealer)
    console.log('→ aviso: sin IA_FLOW_APP_SECRETS_KEY la App no registra runners propios')
  const store = openAppStore(databasePath(cfg), sealer)
  const { sealed, rewrapped } = store.runners.sealReport
  if (sealed + rewrapped > 0) {
    console.log(
      `→ app: secretos de runners propios — ${sealed} cifrado(s) que estaban en claro, ${rewrapped} recifrado(s) con la clave nueva`,
    )
  }
  return store
}

/** Lo que `mountRunner` recibe de la App: sus ámbitos y sus definiciones, si hay base abierta. */
function appOptions(appStore: AppStore | undefined): Pick<MountOptions, 'app'> {
  return appStore
    ? {
        app: {
          definitions: appStore.definitions,
          scopes: appStore.scopes,
          samples: appStore.samples,
          events: appStore.events,
        },
      }
    : {}
}

/** Cierra las bases que estén abiertas. */
function closeAll(...stores: Array<{ close(): void } | undefined>): void {
  for (const store of stores) store?.close()
}

/** La del bundle publicado (`scripts/package-release.ts` la fija con `--define`); desde el árbol
 *  de trabajo, `dev`. */
const VERSION = process.env.IA_FLOW_RUNNER_VERSION ?? 'dev'

/** Un número positivo de un env var, o el default. */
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

/** El OAuth de personas de la App, del ambiente. Sin client id y secret, no hay login. */
function appLoginFromEnv(): AppLoginConfig | undefined {
  const clientId = process.env.IA_FLOW_APP_CLIENT_ID?.trim()
  const clientSecret = process.env.IA_FLOW_APP_CLIENT_SECRET?.trim()
  if (!clientId || !clientSecret) {
    console.log('→ aviso: sin IA_FLOW_APP_CLIENT_ID/_SECRET la App no tiene login de personas')
    return undefined
  }
  const slug = process.env.IA_FLOW_APP_SLUG?.trim()
  return { clientId, clientSecret, ...(slug ? { slug } : {}) }
}

/** Los runners propios que este registra, a los que reenvía (B7) y a los que les emite el token de
 *  su instalación (B7b). `IA_FLOW_APP_ALLOW_LOOPBACK_RUNNERS=1` (sólo desarrollo) acepta
 *  `http://127.0.0.1|localhost`. */
function ownRunnersOf(
  appStore: AppStore | undefined,
  mounted: MountedRunner,
): OwnRunners | undefined {
  if (!appStore) return undefined
  const allowLoopback = process.env.IA_FLOW_APP_ALLOW_LOOPBACK_RUNNERS?.trim() === '1'
  if (allowLoopback) console.log('→ aviso: runners propios en loopback habilitados (sólo dev)')
  return new OwnRunners({
    store: appStore.runners,
    client: new OwnRunnerClient({ allowLoopback }),
    // El token de cada instalación para su runner propio (B7b): sólo si este es la App.
    tokens: (installationId) => mounted.installationToken(installationId),
  })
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
  appStore: AppStore | undefined,
): Promise<void> {
  registerProviders(cfg.providers, { cwd: (ctx) => mounted.services.session.dirFor(ctx), log })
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
  const hosts = mountRemoteHosts(hostIngest(journal), undefined, cfg.hosts.github, cfg.mcp)
  const appLogin = cfg.app ? appLoginFromEnv() : undefined
  const ownRunners = ownRunnersOf(appStore, mounted)
  const inbox = mountInbox(mounted, cfg, store, {
    version: VERSION,
    log,
    ...(appLogin ? { appLogin } : {}),
    ...(ownRunners ? { ownRunners } : {}),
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
  // Las copias de solo lectura de los subagentes que dejó el proceso anterior (ver `sweepSnapshots`).
  void mounted.services.workspace
    .sweepSnapshots()
    .then(
      (swept) => swept > 0 && log(`[workspace] ${swept} copia(s) huérfana(s) de subagentes, fuera`),
    )
    .catch((err: unknown) =>
      log(`[workspace warn] no pude barrer las copias huérfanas: ${String(err)}`),
    )
  const stopHeartbeat = startHeartbeat(
    () => mounted.engine.executions?.stats ?? { running: 0, waiting: 0, paused: 0 },
  )
  await serve(mounted, {
    // `applyRunnerEnv` ya volcó settings.port a este env var.
    port: positiveInt(process.env.IA_FLOW_SERVER_PORT, 3001),
    ...(process.env.IA_FLOW_SERVER_HOST?.trim()
      ? { host: process.env.IA_FLOW_SERVER_HOST.trim() }
      : {}),
    secret: process.env.IA_FLOW_WEBHOOK_SECRET,
    // El runner propio de una instalación: el secreto que le dio el compartido al registrarlo.
    forwardSecret: process.env.IA_FLOW_APP_FORWARD_SECRET,
    ...(ownRunners ? { forward: (delivery, raw) => ownRunners.forward(delivery, raw) } : {}),
    log: (line) => {
      console.log(line)
      runnerLog.info(line)
    },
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
    onIgnored: (event, reason) => store.ignored(event, reason),
  })
  // La poda de la base, recién con el servidor escuchando y por lotes: sincrónica al montar, con
  // una base de GB, el pod no llegaba a responder `/health` antes de la liveness (T47).
  const stopPruning = startPruning({ steps: () => store.pruneSteps(), log })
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
      stopPruning()
      stopClosedPrSweep()
      mcpHost?.close()
      hosts.close()
      inbox.close()
      mounted.stop()
      closeAll(appStore, store)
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
    // Los PRs de cada repo, con el cliente de su instalación.
    pullRequests: githubPullRequests((owner, repo) => mounted.githubForRepo(owner, repo)),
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

/** Un host de persona que le deja a cada corrida todos los MCP de la máquina, o uno con `hostMcp`
 *  y una versión del CLI distinta de la probada: se avisa al montar. */
async function warnPersonalHostMcp(
  cfg: Parameters<typeof personalHostMcpWarning>[0],
): Promise<void> {
  const warnings = [personalHostMcpWarning(cfg)]
  if (hostUsesHostMcp(cfg)) {
    warnings.push(hostMcpCliNotice(await claudeVersion()))
  }
  for (const warning of warnings) {
    if (!warning) continue
    console.log(`→ aviso: ${warning}`)
    runnerLog.warn(warning)
  }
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
  registerProviders(cfg.providers, { cwd: (ctx) => mounted.services.session.dirFor(ctx), log })
  // Un agente con `remote:*` necesita que sus hosts lo alcancen también en un evento suelto.
  const hosts =
    process.env.IA_FLOW_HOST_TOKEN?.trim() || cfg.hosts.github
      ? mountRemoteHosts(hostIngest(route), undefined, cfg.hosts.github, cfg.mcp)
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

async function main(): Promise<'serving' | 'done'> {
  // Antes de cargar la config: sus actions resuelven `@ia-flow/*` y `zod` por acá, vivan donde vivan.
  registerVirtualModules()
  const args = parseArgs(process.argv.slice(2))
  // El runner.yaml a correr, o su carpeta. RUNNER_CONFIG_DIR queda como alias (el Dockerfile de un
  // deploy lo fija a la carpeta que hornea).
  const configPath = expandHome(
    args.config ?? process.env.RUNNER_CONFIG ?? process.env.RUNNER_CONFIG_DIR ?? DEFAULT_CONFIG_DIR,
  )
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
    await warnPersonalHostMcp(cfg)
    const mountedHost = await mountHost(cfg, {
      ...(process.env.WORKSPACE_DIR ? { workspaceDir: process.env.WORKSPACE_DIR } : {}),
      log,
    })
    startHosting(mountedHost, started)
    return 'serving'
  }

  // Reproducir lo guardado contra el engine de esta config, sin red, sin base propia y sin correr nada.
  if (args.replayEvents) {
    console.log(`→ config: ${cfg.runnerPath} — replay de ${args.replayEvents.db}`)
    const mounted = await mountRunner(cfg, { log, offline: true })
    try {
      const diffs = await runReplay(mounted, args.replayEvents, log)
      process.exitCode = diffs > 0 ? 1 : 0
    } finally {
      mounted.stop()
    }
    return 'done'
  }

  // La memoria de lo que pasa (bandeja, asistente).
  const store = openActivityStore(cfg)
  route.to({ write: (record) => store.writeTrace(record) })
  console.log(
    `→ config: ${cfg.runnerPath} — ${cfg.projects.length} proyecto(s), ${cfg.repos.length} repos, ${cfg.mcp.length} mcp`,
  )

  // Los MCP propios arrancan antes que el catálogo: el que los nombra (`hosted`) los prueba vivos.
  const mcpHost =
    args.serve && Object.keys(cfg.mcpHost).length > 0
      ? await startMcpHost(cfg.mcpHost, { log })
      : undefined
  await mcpHost?.ready()

  // La App (`app:`): sus ámbitos y sus definiciones, en la misma base, antes de montar el runner.
  const appStore = openApp(cfg)
  const mounted = await mountRunner(cfg, {
    workspaceDir: process.env.WORKSPACE_DIR,
    log,
    dispatchJournal: store.dispatchJournal,
    ...(mcpHost ? { mcpHost } : {}),
    ...appOptions(appStore),
  })
  reportBoot(mounted, envReport)

  if (args.serve) {
    await startServing(mounted, cfg, started, store, mcpHost, log, appStore)
    return 'serving'
  }
  try {
    if (args.replayPr || args.event || args.issue)
      await dispatchOne(mounted, cfg, args, started, log)
    return 'done'
  } finally {
    mounted.stop()
    closeAll(appStore, store)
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
