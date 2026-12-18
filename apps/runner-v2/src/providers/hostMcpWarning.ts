/**
 * Un host con identidad (`host.auth: github`: la máquina de una persona) que corre el CLI `claude`
 * sin `hostMcp` en su provider le deja a cada corrida TODOS los MCP de esa máquina: los de la
 * config de usuario (su Slack, sus bases), los de sus plugins y los del repo. No se impide —un host
 * de equipo puede querer eso—, pero se avisa al montar.
 */
import { CLAUDE_CLI_TYPE } from './providers.js'

interface HostView {
  host: { provider?: string; auth?: 'token' | 'github' }
  providers: Record<string, Record<string, unknown>>
}

/** El aviso, o `undefined` si no corresponde. */
export function personalHostMcpWarning({ host, providers }: HostView): string | undefined {
  if (host.auth !== 'github' || !host.provider) return undefined
  const config = providers[host.provider]
  if (config?.type !== CLAUDE_CLI_TYPE || config.hostMcp !== undefined) return undefined
  return `el host corre con la identidad de una persona y providers.${host.provider} no tiene hostMcp: cada corrida carga todos los MCP de esta máquina (config de usuario, plugins y repo). Con \`hostMcp: []\`, sólo los de la corrida`
}
