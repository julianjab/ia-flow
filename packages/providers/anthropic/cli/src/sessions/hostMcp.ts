/**
 * Los MCP del propio host que una sesión puede usar (`hostMcp`). Sin esto, el CLI carga además de
 * los de la corrida TODOS los que tenga la máquina: los de la config de usuario (`~/.claude.json`),
 * los de sus plugins y los del `.mcp.json` del repo. En la máquina de una persona eso es su Slack,
 * sus bases, sus dashboards: un agente que corre ahí los tendría a mano.
 *
 * Con `hostMcp`, la sesión corre con `--strict-mcp-config`: sólo el `--mcp-config` de la corrida
 * (el MCP `ia-flow` y los externos del agente) más los de esta lista, copiados por nombre del
 * `mcpServers` de la config de usuario del host. `[]` es sólo la corrida.
 *
 * Falla cerrado: una config que no se puede leer o que no es JSON válido, un nombre que no está, o
 * uno que choca con un MCP de la corrida hacen fallar el lanzamiento con el motivo.
 */
import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'

/** La versión del CLI con la que se probó qué carga `--strict-mcp-config` y qué hay que apagar
 *  aparte (`--no-chrome`, `BUILTIN_PLUGIN_MCPS`). Con otra, la lista de permitidos del
 *  `PreToolUse` sigue negando lo que sobre, pero hay que repetir la prueba (README). */
export const HOST_MCP_TESTED_CLI = '2.1.352'

/** Un aviso si `claude --version` (su salida) no es la versión probada; `undefined` si lo es. */
export function hostMcpCliNotice(versionOutput: string): string | undefined {
  const version = versionOutput.match(/\d+\.\d+\.\d+/)?.[0]
  if (version === HOST_MCP_TESTED_CLI) return undefined
  return `hostMcp se probó con Claude Code ${HOST_MCP_TESTED_CLI} y este host tiene ${version ?? 'una versión que no se pudo leer'}: la lista de permitidos sigue negando los MCP que sobren, pero conviene repetir la prueba de /mcp (README del provider)`
}

/** La config de usuario del CLI: `$CLAUDE_CONFIG_DIR/.claude.json`, o `~/.claude.json`. */
export function userConfigPath(env: NodeJS.ProcessEnv = process.env): string {
  return join(env.CLAUDE_CONFIG_DIR || homedir(), '.claude.json')
}

/** La definición de cada MCP de `names`, de la config de usuario del host. */
export async function hostMcpServers(
  names: string[],
  path = userConfigPath(),
): Promise<Record<string, unknown>> {
  if (names.length === 0) return {}
  let raw: string
  try {
    raw = await readFile(path, 'utf8')
  } catch (error) {
    throw new Error(`hostMcp: no pude leer ${path} (${(error as NodeJS.ErrnoException).code})`)
  }
  let config: unknown
  try {
    config = JSON.parse(raw)
  } catch {
    throw new Error(`hostMcp: ${path} no es JSON válido`)
  }
  const servers = (config as { mcpServers?: unknown } | null)?.mcpServers
  if (typeof servers !== 'object' || servers === null || Array.isArray(servers)) {
    throw new Error(`hostMcp: ${path} no tiene un mcpServers`)
  }
  const out: Record<string, unknown> = {}
  for (const name of names) {
    // `Object.hasOwn`: `toString`, `__proto__` y compañía no son servidores.
    const server = Object.hasOwn(servers, name)
      ? (servers as Record<string, unknown>)[name]
      : undefined
    if (typeof server !== 'object' || server === null || Array.isArray(server)) {
      throw new Error(`hostMcp: "${name}" no está en el mcpServers de ${path}`)
    }
    out[name] = server
  }
  return out
}
