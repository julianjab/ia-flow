import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { McpServerRef } from '@ia-flow/agent-engine'
import type { RunDeadline } from '@ia-flow/provider-shared'
import { type ClaudeCliConfig, type ClaudeCliMode, disallowedToolsOf } from './config.js'
import type { RunEndpoints } from './RunServer.js'
import { writeSessionFiles } from './SessionFiles.js'
import type { CliSession, Launcher } from './sessions/CliSession.js'
import { PrintLauncher } from './sessions/PrintLauncher.js'
import { projectMcpServers } from './sessions/projectMcp.js'
import { TmuxLauncher } from './sessions/TmuxLauncher.js'

/** Lo que hace falta para lanzar una sesión del CLI contra el canal de una corrida. */
export interface CliLaunchSpec {
  /** Dónde le habla la sesión a su corrida: el servidor local del provider, o la API de un runner
   *  (un host remoto). La sesión no distingue: son dos URLs con el token en el path. */
  endpoints: RunEndpoints
  /** El worktree de la task. */
  cwd: string
  /** `<agente>-task-<n>`: el nombre de la sesión (`tmux ls`). */
  label: string
  /** El prompt del turno: el del agente, o lo que pasó si se retoma. */
  prompt: string
  systemPrompts: string[]
  /** Las tools terminales, para la nota de sesión desatendida. */
  exits: string[]
  /** Los MCP externos del agente (`github-mcp`, …). */
  mcpServers: McpServerRef[]
  /** La config ya mezclada (provider + agente). */
  config: ClaudeCliConfig
  /** Una sesión nueva con ese id, o retomar la que tiene ese id. */
  session: { id: string; resume: boolean }
  /** El límite de tiempo de la corrida, para el brief del system prompt. Tiene que ser el mismo
   *  con el que se corta la sesión: la hora anunciada es la del corte. */
  deadline?: RunDeadline
  /** Default: `claude`. */
  bin?: string
  /** Cómo se lanza cada modo (tests). */
  launchers?: Partial<Record<ClaudeCliMode, Launcher>>
}

export interface LaunchedCli {
  session: CliSession
  /** Borra los archivos de la sesión (llevan tokens). */
  cleanup(): Promise<void>
}

/**
 * Lanza una sesión del CLI `claude` apuntando al canal de una corrida — sin crearlo: el canal (las
 * tools por MCP, los hooks) es de quien espera el resultado. Lo usan el `ClaudeCliProvider` (canal
 * en su servidor local) y un host remoto (canal en la API del runner que le dio la tarea).
 */
/** Los flags que cambian qué config de MCP o qué settings lee el CLI: con `rejectProjectMcp`, un
 *  `args` del agente no puede traerlos (el último `--settings` pisaría la protección). */
const MCP_GUARD_FLAGS = ['--settings', '--setting-sources', '--mcp-config', '--strict-mcp-config']

/** Por qué `args` no se puede usar con `rejectProjectMcp`, o `undefined` si se puede. */
export function mcpGuardViolation(args: string[]): string | undefined {
  const flag = args.find((arg) =>
    MCP_GUARD_FLAGS.some((guarded) => arg === guarded || arg.startsWith(`${guarded}=`)),
  )
  return flag === undefined
    ? undefined
    : `args trae ${flag.split('=')[0]}, que con rejectProjectMcp no se acepta: podría volver a habilitar los MCP del repo`
}

/** Con `rejectProjectMcp`, tira si `args` trae un flag que la podría pisar. */
function assertMcpGuard(config: ClaudeCliConfig): void {
  const why = config.rejectProjectMcp ? mcpGuardViolation(config.args ?? []) : undefined
  if (why) throw new Error(why)
}

export async function launchCli(spec: CliLaunchSpec): Promise<LaunchedCli> {
  assertMcpGuard(spec.config)
  const files = await writeSessionFiles({
    endpoints: spec.endpoints,
    systemPrompts: spec.systemPrompts,
    exits: spec.exits,
    mcpServers: spec.mcpServers,
    env: credentialEnv(spec.config.env ?? {}),
    ...(spec.config.model ? { model: spec.config.model } : {}),
    disallowedTools: disallowedToolsOf(spec.config),
    args: spec.config.args ?? [],
    session: spec.session,
    ...(spec.deadline ? { deadline: spec.deadline } : {}),
    // Antes de escribir nada: un `.mcp.json` del repo ilegible o raro hace fallar el lanzamiento.
    ...(spec.config.rejectProjectMcp
      ? { rejectedProjectMcp: await projectMcpServers(spec.cwd) }
      : {}),
  })
  try {
    const promptFile = join(files.dir, 'prompt.md')
    await writeFile(promptFile, spec.prompt, { mode: 0o600 })
    const mode = spec.config.mode ?? 'print'
    const launcher =
      spec.launchers?.[mode] ?? (mode === 'tmux' ? new TmuxLauncher() : new PrintLauncher())
    const session = await launcher.launch({
      bin: spec.bin ?? 'claude',
      argv: files.argv,
      promptFile,
      cwd: spec.cwd,
      label: spec.label,
      ...(spec.config.surface ? { surface: true } : {}),
      ...(spec.config.rejectProjectMcp ? { rejectProjectMcp: true } : {}),
    })
    return { session, cleanup: () => files.cleanup() }
  } catch (error) {
    await files.cleanup().catch(() => {})
    throw error
  }
}

/** La credencial OAuth del CLI viaja en el `--settings`, no en el shell. */
function credentialEnv(env: Record<string, string>): Record<string, string> {
  const token = process.env.CLAUDE_CODE_OAUTH_TOKEN
  return token && !env.CLAUDE_CODE_OAUTH_TOKEN ? { CLAUDE_CODE_OAUTH_TOKEN: token, ...env } : env
}
