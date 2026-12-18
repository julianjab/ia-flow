import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { McpServerRef } from '@ia-flow/agent-engine'
import {
  MCP_SERVER_NAME,
  mcpToolName,
  type RunDeadline,
  resolveMcpToken,
} from '@ia-flow/provider-shared'
import type { RunEndpoints } from './RunServer.js'

/** Los hooks de Claude Code que se reenvían al runner: traza (`Pre`/`PostToolUse`), inbox
 *  (`PostToolUse`, `Stop`) y cierre (`Stop`). */
const HOOKS = [
  'PreToolUse',
  'PostToolUse',
  'Stop',
  'SubagentStop',
  'SessionStart',
  'UserPromptSubmit',
] as const
const TOOL_HOOKS = new Set<string>(['PreToolUse', 'PostToolUse'])

export interface SessionSpec {
  endpoints: RunEndpoints
  /** Los system prompts del agente, ya resueltos. */
  systemPrompts: string[]
  /** Las tools terminales, para la nota de sesión desatendida. */
  exits: string[]
  /** Los MCP externos del agente (`github-mcp`, …). */
  mcpServers: McpServerRef[]
  /** Van al `env` del `--settings`. */
  env: Record<string, string>
  model?: string
  /** `--disallowedTools`; vacío = sin el flag. */
  disallowedTools: string[]
  args: string[]
  /** La sesión del CLI: una nueva con ese id, o retomar la que tiene ese id. */
  session: { id: string; resume: boolean }
  /** Los MCP del `.mcp.json` del repo que la sesión no lanza (`rejectProjectMcp`): van al
   *  `--settings` como `disabledMcpjsonServers`, en JSON (nunca por la línea de comandos). */
  rejectedProjectMcp?: string[]
  /** Con esto, `--strict-mcp-config`: la sesión carga sólo el `--mcp-config` (la corrida, los del
   *  agente y estos, los del propio host por nombre — `sessions/hostMcp.ts`). */
  hostMcp?: Record<string, unknown>
  /** El límite de tiempo de la corrida: su brief va al final de la nota de sesión desatendida. */
  deadline?: RunDeadline
}

export interface SessionFiles {
  /** Los flags comunes a los dos modos (sin el prompt ni `-p`). */
  argv: string[]
  dir: string
  cleanup(): Promise<void>
}

/**
 * Lo que la sesión lee de disco, en una carpeta propia (0700) con archivos 0600 — el `--settings`
 * y el `--mcp-config` llevan tokens:
 *
 * - `--append-system-prompt-file`: los system prompts del agente y, última, la nota de sesión
 *   desatendida (es del engine: describe cómo corre, gana sobre lo que diga el agente).
 * - `--settings`: `env` (la credencial y lo que pida el agente, sin pasar por el shell) y los
 *   hooks, que le pegan al servidor local con `curl` (un `|| true`: un hook que falla nunca corta
 *   la sesión).
 * - `--mcp-config`: el MCP de la corrida (`ia-flow`) y los externos del agente, con su token
 *   como header.
 *
 * Todo el CLI queda habilitado (`--dangerously-skip-permissions`): corre sin nadie que apruebe.
 */
export async function writeSessionFiles(spec: SessionSpec): Promise<SessionFiles> {
  // Antes de crear nada: un `hostMcp` que choca con la corrida tira acá, sin dejar archivos.
  const mcpServers = await mcpConfig(spec)
  const dir = await mkdtemp(join(tmpdir(), 'ia-flow-claude-'))
  const file = async (name: string, content: string) => {
    const path = join(dir, name)
    await writeFile(path, content, { mode: 0o600 })
    return path
  }
  const sysprompt = await file('system-prompt.md', systemPrompt(spec))
  const allowed = spec.hostMcp ? Object.keys(mcpServers.mcpServers) : undefined
  const settings = await file('settings.json', JSON.stringify(settingsOf(spec, allowed), null, 2))
  const mcp = await file('mcp.json', JSON.stringify(mcpServers, null, 2))
  const argv = [
    spec.session.resume ? '--resume' : '--session-id',
    spec.session.id,
    '--settings',
    settings,
    '--mcp-config',
    mcp,
    ...(spec.hostMcp ? ['--strict-mcp-config', '--no-chrome'] : []),
    '--append-system-prompt-file',
    sysprompt,
    '--dangerously-skip-permissions',
    ...(spec.model ? ['--model', spec.model] : []),
    // Un solo argumento separado por comas: el flag es variádico y se comería lo que venga atrás.
    ...(spec.disallowedTools.length > 0
      ? ['--disallowedTools', spec.disallowedTools.join(',')]
      : []),
    ...spec.args,
  ]
  return { argv, dir, cleanup: () => rm(dir, { recursive: true, force: true }) }
}

/** Cómo corre la sesión: sin nadie que conteste, con qué tools termina y, si se sabe, hasta qué
 *  hora corre (`deadline`). */
export function unattendedNote(exits: string[], deadline?: RunDeadline): string {
  return [
    '## Sesión desatendida',
    '',
    'Esta sesión corre sin supervisión humana: nadie va a leer una pregunta ni responderla. No',
    'preguntes ni esperes confirmación — tomá la mejor decisión con el contexto que tenés y seguí.',
    'Antes de terminar, dejá publicado todo lo que el flujo de trabajo requiera.',
    '',
    `Tu turno termina SÓLO llamando a una de estas tools del servidor \`${MCP_SERVER_NAME}\`: ${exits.map((exit) => `\`${exit}\``).join(', ')}, o \`${mcpToolName('fail_turn')}\` si no podés completar la tarea. Terminar sin llamarlas no cuenta.`,
    ...(deadline ? ['', deadline.brief()] : []),
  ].join('\n')
}

function systemPrompt(spec: SessionSpec): string {
  const agent = spec.systemPrompts.filter((text) => text.trim()).join('\n\n')
  const note = unattendedNote(spec.exits.map(mcpToolName), spec.deadline)
  return agent ? `${agent}\n\n${note}` : note
}

/** `allowed`: con `hostMcp`, los MCP del `--mcp-config` (los únicos cuyas tools se pueden
 *  llamar). */
function settingsOf(spec: SessionSpec, allowed?: string[]): Record<string, unknown> {
  const hook = (event: string) => ({
    type: 'command',
    command: `curl -sS --max-time 15 -X POST -H 'content-type: application/json' --data-binary @- '${spec.endpoints.hooks}/${event}' || true`,
  })
  const hooks: Record<string, unknown[]> = Object.fromEntries(
    HOOKS.map((event) => [
      event,
      [TOOL_HOOKS.has(event) ? { matcher: '.*', hooks: [hook(event)] } : { hooks: [hook(event)] }],
    ]),
  )
  if (allowed) hooks.PreToolUse = [mcpAllowlistHook(allowed), ...(hooks.PreToolUse ?? [])]
  return {
    ...(Object.keys(spec.env).length > 0 ? { env: spec.env } : {}),
    hooks,
    ...(spec.rejectedProjectMcp
      ? { enableAllProjectMcpServers: false, disabledMcpjsonServers: spec.rejectedProjectMcp }
      : {}),
    ...(spec.hostMcp
      ? { enabledPlugins: Object.fromEntries(BUILTIN_PLUGIN_MCPS.map((id) => [id, false])) }
      : {}),
  }
}

/** Los plugins que trae el propio CLI con un MCP que `--strict-mcp-config` no apaga (probado con
 *  Claude Code 2.1.352: `easel`, 1 tool). Con `hostMcp` se apagan en el `--settings`; el de
 *  Chrome, con `--no-chrome`. `computer-use` arranca apagado. */
export const BUILTIN_PLUGIN_MCPS = ['cc-plugin-easel@builtin']

/** Cómo nombra el CLI a un servidor en sus tools (`mcp__<servidor>__<tool>`). */
export function mcpToolPrefix(server: string): string {
  return server.replace(/[^A-Za-z0-9_-]/g, '_')
}

/**
 * La lista de permitidos de MCP, que falla cerrado: un `PreToolUse` que niega cualquier tool
 * `mcp__<servidor>__*` de un servidor que no está en `allowed`. Lo que el CLI cargue de más (uno
 * propio de una versión nueva, Chrome, `computer-use`, el IDE, un conector de claude.ai) no se
 * puede llamar. Es local: un `printf`, sin red, así que no depende de que el canal conteste. Un
 * nombre que el CLI normalice distinto de `mcpToolPrefix` también queda negado (cerrado).
 */
export function mcpAllowlistHook(allowed: string[]): Record<string, unknown> {
  // `[A-Za-z0-9_-]` no tiene nada que escapar en una regex (ni con la flag `u`).
  const names = allowed.map(mcpToolPrefix)
  // Las tools del CLI que llegan a CUALQUIER servidor cargado y no empiezan por `mcp__` (los
  // recursos, y `SlashCommand`, que invoca los prompts `/mcp__<servidor>__<prompt>`): con `hostMcp`
  // se niegan siempre (una corrida no las usa).
  const matcher = `^(?:mcp__(?!(?:${names.join('|')})__).*|${MCP_ANY_SERVER_TOOLS.join('|')})$`
  const reason =
    'Este MCP no es de la corrida: en este host la sesión sólo puede usar los MCP de la corrida y los que el host presta (hostMcp).'
  const deny = {
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason: reason,
    },
  }
  // El JSON y, además, `exit 2` con el motivo en stderr: el CLI lo toma como bloqueo aunque deje
  // de leer `permissionDecision` (si no, un hook que sale con 0 deja correr la tool).
  const command = `printf '%s\\n' '${JSON.stringify(deny)}'; printf '%s\\n' '${reason}' >&2; exit 2`
  return { matcher, hooks: [{ type: 'command', command }] }
}

/** Las tools del CLI que llegan a cualquier MCP cargado: leer sus recursos e invocar sus prompts
 *  (`SlashCommand` con `/mcp__<servidor>__<prompt>`). */
export const MCP_ANY_SERVER_TOOLS = ['ListMcpResourcesTool', 'ReadMcpResourceTool', 'SlashCommand']

/** El MCP de la corrida y los externos que tienen URL (el CLI no recibe uno sin transporte
 *  remoto desde acá). Uno con token renovable (una función) va por el servidor local, que le pone
 *  el del momento a cada request; uno con token fijo, con su header. */
async function mcpConfig(spec: SessionSpec): Promise<{ mcpServers: Record<string, unknown> }> {
  const servers: Record<string, unknown> = {
    [MCP_SERVER_NAME]: { type: 'http', url: spec.endpoints.mcp },
  }
  for (const { id, config } of spec.mcpServers) {
    if (typeof config.url !== 'string' || id === MCP_SERVER_NAME) continue
    const type = config.type === 'sse' ? 'sse' : 'http'
    if (spec.endpoints.upstreams.includes(id)) {
      servers[id] = { type, url: `${spec.endpoints.upstream}/${encodeURIComponent(id)}` }
      continue
    }
    const token = await resolveMcpToken(config.authorizationToken)
    servers[id] = {
      type,
      url: config.url,
      ...(token ? { headers: { Authorization: `Bearer ${token}` } } : {}),
    }
  }
  for (const [name, server] of Object.entries(spec.hostMcp ?? {})) {
    if (name in servers) throw new Error(`hostMcp: "${name}" choca con un MCP de la corrida`)
    servers[name] = server
  }
  return { mcpServers: servers }
}
