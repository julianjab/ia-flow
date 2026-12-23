/** Cómo lanzar una sesión del CLI. */
export interface LaunchSpec {
  /** El binario (`claude`). */
  bin: string
  /** Los flags comunes (`SessionFiles.argv`); cada modo suma los suyos. */
  argv: string[]
  /** El prompt del turno: el del agente, o lo que pasó si se retoma. */
  promptFile: string
  /** El worktree de la task. */
  cwd: string
  /** Para nombrar la sesión (`<agente>-task-<n>`). */
  label: string
  /** Sólo tmux: traerla al frente en iTerm. */
  surface?: boolean
  /** Los MCP del repo no se aceptan: si el CLI igual pregunta por uno, la sesión se cierra. */
  rejectProjectMcp?: boolean
}

/** Cómo terminó el proceso: su código (si se sabe) y lo que escribió, para el resumen. */
export interface SessionExit {
  code: number | null
  output: string
}

import type { SessionRef } from './orphans.js'

/** Una sesión lanzada: cuándo terminó sola, y cómo cortarla. */
export interface CliSession {
  readonly exited: Promise<SessionExit>
  /** Para los logs: `tmux attach -t …`, `pid 123`. */
  readonly describe: string
  /** Dónde corre: lo que se guarda para cerrarla si queda huérfana tras un reinicio. */
  readonly ref?: SessionRef
  close(): Promise<void>
}

export interface Launcher {
  launch(spec: LaunchSpec): Promise<CliSession>
}

/** Las credenciales de un host remoto (`IA_FLOW_HOST_TOKEN`, `IA_FLOW_HOST_GITHUB_TOKEN`, las que
 *  vengan con ese prefijo): el CLI corre código del agente, que las podría leer y suscribirse como
 *  ese host. */
export const HOST_SECRET_PREFIX = 'IA_FLOW_HOST_'
/** Y cualquier otra de ia-flow con cara de secreto (`IA_FLOW_API_TOKEN`, `IA_FLOW_WEBHOOK_SECRET`…). */
const IA_FLOW_SECRET = /^IA_FLOW_[A-Z0-9_]*(TOKEN|SECRET|KEY|PASSWORD|PEM)/

/** Lo que el CLI no hereda. Es una lista de negación: un secreto con otro nombre se hereda (el
 *  seguimiento es pasar a una lista de permitidos). */
export function isCliSecret(name: string): boolean {
  return (
    name === 'ANTHROPIC_API_KEY' || name.startsWith(HOST_SECRET_PREFIX) || IA_FLOW_SECRET.test(name)
  )
}

/** El ambiente del CLI: el del runner sin `ANTHROPIC_API_KEY` —así gana la credencial OAuth
 *  (`CLAUDE_CODE_OAUTH_TOKEN`) y no se factura por API— ni las credenciales de ia-flow
 *  (`isCliSecret`). */
export function cliEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {}
  for (const [name, value] of Object.entries(process.env)) {
    if (!isCliSecret(name)) env[name] = value
  }
  return env
}

/** Para el comando de una sesión de tmux: `unset` de lo que `cliEnv` saca. Una sesión nueva hereda
 *  el ambiente del SERVIDOR tmux (que puede haber arrancado otro proceso), no el de quien la crea.
 *  Sólo nombres, que salen del propio ambiente de la sesión: ningún valor pasa por la línea de
 *  comandos. */
export const UNSET_CLI_SECRETS =
  "unset ANTHROPIC_API_KEY $(env | sed -n 's/^\\(IA_FLOW_[A-Za-z0-9_]*\\)=.*/\\1/p' | " +
  "grep -E '^IA_FLOW_HOST_|^IA_FLOW_[A-Z0-9_]*(TOKEN|SECRET|KEY|PASSWORD|PEM)')"
