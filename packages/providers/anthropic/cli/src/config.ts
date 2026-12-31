import { z } from 'zod'

/** `print`: `claude -p`, headless, dentro del proceso. `tmux`: una sesión interactiva en tmux, que
 *  un humano puede mirar (`tmux attach`) o traer al frente en iTerm (`surface`). */
export const ClaudeCliMode = z.enum(['print', 'tmux'])
export type ClaudeCliMode = z.infer<typeof ClaudeCliMode>

/**
 * Lo que un agente puede fijar en su `providerConfig` (y el provider tener de default, en
 * `runner.yaml`). Estricto: una clave de otro provider (ej. `maxTokens`) es un error al montar, no
 * config muerta.
 */
export const ClaudeCliConfig = z.strictObject({
  mode: ClaudeCliMode.optional(),
  /** `--model` (ej. `opus`, `claude-sonnet-5`). Sin esto, el default del CLI. */
  model: z.string().min(1).optional(),
  /** Flags extra del CLI, tal cual (ej. `["--effort", "high"]`). */
  args: z.array(z.string()).optional(),
  /** Variables de entorno de la sesión (van al `--settings`, no al shell). */
  env: z.record(z.string(), z.string()).optional(),
  /** Sólo `tmux`: abrir la sesión en una pestaña de iTerm (macOS). */
  surface: z.boolean().optional(),
  /** Los servidores MCP que el repo define en un `.mcp.json` (el del worktree y los de las carpetas
   *  de arriba) no se lanzan ni se pregunta por ellos (`sessions/projectMcp.ts`): siguen los de la
   *  corrida y los del propio host. Para un host en la máquina de una persona. Default: no. */
  rejectProjectMcp: z.boolean().optional(),
  /** Los MCP del propio host que la sesión puede usar, por nombre (del `mcpServers` de su
   *  `~/.claude.json`). Con esto corre con `--strict-mcp-config`: la corrida, los del agente y
   *  éstos, nada más — ni los demás de la config de usuario, ni los de plugins, ni los del repo
   *  (`sessions/hostMcp.ts`). `[]`: sólo los de la corrida. Para un host en la máquina de una
   *  persona. Default: sin esto, el CLI carga todos los que tenga la máquina (como hoy). */
  hostMcp: z.array(z.string().min(1)).optional(),
  /** Cuánto puede durar una corrida antes de cortarla. Default: 120. */
  timeoutMinutes: z.number().int().positive().optional(),
  /** Cuántas veces se le insiste al modelo que cierre con `submit_*` cuando intenta terminar sin
   *  hacerlo. Default: 2. */
  maxStopNudges: z.number().int().min(0).optional(),
  /** `--disallowedTools`: tools del CLI que la sesión no ve. Reemplaza el default del modo
   *  (`PRINT_DISALLOWED_TOOLS` en `print`, ninguna en `tmux`); `[]` las habilita todas. */
  disallowedTools: z.array(z.string().min(1)).optional(),
})
export type ClaudeCliConfig = z.infer<typeof ClaudeCliConfig>

/**
 * Las tools que corren en background y vuelven al modelo más tarde. En `print` no hay nadie que
 * lo despierte: la tool devuelve al instante y el modelo la vuelve a armar en loop, releyendo todo
 * el contexto en cada vuelta. En `tmux` la sesión sigue viva y sí sirven.
 */
export const PRINT_DISALLOWED_TOOLS = [
  'Monitor',
  'ScheduleWakeup',
  'CronCreate',
  'CronDelete',
  'CronList',
] as const

/** Las tools que la sesión no ve: las de la config, o el default de su modo. */
export function disallowedToolsOf(config: ClaudeCliConfig): string[] {
  if (config.disallowedTools) return config.disallowedTools
  return (config.mode ?? 'print') === 'print' ? [...PRINT_DISALLOWED_TOOLS] : []
}

/** Tira con el detalle si `raw` no es una config válida. */
export function parseClaudeCliConfig(raw: unknown): ClaudeCliConfig {
  const parsed = ClaudeCliConfig.safeParse(raw ?? {})
  if (!parsed.success) {
    throw new Error(`providerConfig de claude-cli inválido\n${z.prettifyError(parsed.error)}`)
  }
  return parsed.data
}

/** La del agente sobre la del provider, clave por clave (`env` y `args` se suman). Salvo
 *  `rejectProjectMcp` y `hostMcp`, que sólo salen de la config del provider (la del host): un
 *  agente no las puede apagar ni ampliar. */
export function mergeClaudeCliConfig(
  defaults: ClaudeCliConfig,
  agent: ClaudeCliConfig,
): ClaudeCliConfig {
  const { rejectProjectMcp: _ignored, hostMcp: _alsoIgnored, ...fromAgent } = agent
  const merged: ClaudeCliConfig = {
    ...defaults,
    ...fromAgent,
    env: { ...defaults.env, ...agent.env },
    args: [...(defaults.args ?? []), ...(agent.args ?? [])],
  }
  if (defaults.rejectProjectMcp === undefined) delete merged.rejectProjectMcp
  else merged.rejectProjectMcp = defaults.rejectProjectMcp
  if (defaults.hostMcp === undefined) delete merged.hostMcp
  else merged.hostMcp = [...defaults.hostMcp]
  return merged
}
