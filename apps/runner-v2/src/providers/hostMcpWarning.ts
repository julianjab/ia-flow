/**
 * Un host con identidad (`host.auth: github`: la máquina de una persona) que corre el CLI `claude`
 * sin `hostMcp` en su provider le deja a cada corrida TODOS los MCP de esa máquina: los de la
 * config de usuario (su Slack, sus bases), los de sus plugins y los del repo. No se impide —un host
 * de equipo puede querer eso—, pero se avisa al montar.
 */
import { execFile } from 'node:child_process'
import { accessSync, constants } from 'node:fs'
import { delimiter, dirname, isAbsolute, join } from 'node:path'
import { promisify } from 'node:util'
import { CLAUDE_CLI_TYPE } from './providers.js'

/** La ruta de `bin` en el `PATH` (absoluta, ejecutable), o `undefined`. */
export function resolveBin(bin: string, path = process.env.PATH ?? ''): string | undefined {
  for (const dir of path.split(delimiter)) {
    if (!dir || !isAbsolute(dir)) continue
    const candidate = join(dir, bin)
    try {
      accessSync(candidate, constants.X_OK)
      return candidate
    } catch {}
  }
  return undefined
}

/** La salida de `claude --version` (vacía si no está o falla): por la ruta resuelta y con un
 *  entorno mínimo, sin heredar el del host. */
export async function claudeVersion(env: NodeJS.ProcessEnv = process.env): Promise<string> {
  const bin = resolveBin('claude', env.PATH)
  if (!bin) return ''
  const minimal = { HOME: env.HOME ?? '', PATH: [dirname(bin), '/usr/bin', '/bin'].join(delimiter) }
  return promisify(execFile)(bin, ['--version'], { timeout: 10_000, env: minimal })
    .then(({ stdout }) => stdout.toString())
    .catch(() => '')
}

interface HostView {
  host: { provider?: string; auth?: 'token' | 'github' }
  providers: Record<string, Record<string, unknown>>
}

/** Si el provider del host es `claude-cli` con `hostMcp`: entonces hay que mirar la versión del CLI
 *  (`hostMcpCliNotice`). */
export function hostUsesHostMcp({ host, providers }: HostView): boolean {
  const config = host.provider ? providers[host.provider] : undefined
  return config?.type === CLAUDE_CLI_TYPE && config.hostMcp !== undefined
}

/** El aviso, o `undefined` si no corresponde. */
export function personalHostMcpWarning({ host, providers }: HostView): string | undefined {
  if (host.auth !== 'github' || !host.provider) return undefined
  const config = providers[host.provider]
  if (config?.type !== CLAUDE_CLI_TYPE || config.hostMcp !== undefined) return undefined
  return `el host corre con la identidad de una persona y providers.${host.provider} no tiene hostMcp: cada corrida carga todos los MCP de esta máquina (config de usuario, plugins y repo). Con \`hostMcp: []\`, sólo los de la corrida`
}
