/**
 * El catálogo MCP que los agentes nombran por id (`mcpServers: [github-mcp]`): cada servidor de
 * `runner.yaml` con sus `${VAR}` resueltos y probado. `${GITHUB_TOKEN}` es SIEMPRE el installation
 * token de la App (nunca del env); el resto sale de `process.env`.
 */
import type { McpServerRef } from '@ia-flow/agent-engine'
import type { GithubAuth } from '@ia-flow/github-auth'
import type { McpEntry } from '../config/RunnerConfig.js'

/** La variante de lectura de cada MCP (`assumeReadOnly: true` → él mismo; `readOnlyAs` → ésa): lo único
 *  que un subagente hereda de su padre (`Catalogs.readOnlyMcp`). */
export function readOnlyMcpOf(entries: McpEntry[]): (id: string) => string | undefined {
  const byId = new Map(entries.map((entry) => [entry.id, entry]))
  return (id) => {
    const entry = byId.get(id)
    return entry?.assumeReadOnly ? entry.id : entry?.readOnlyAs
  }
}

export async function interpolate(value: string, resolveSecret: (name: string) => Promise<string>) {
  let out = value
  for (const match of value.matchAll(/\$\{([A-Z0-9_]+)\}/g)) {
    out = out.replace(match[0], await resolveSecret(match[1] as string))
  }
  return out
}

/**
 * ¿El MCP contesta? Anthropic rechaza la request ENTERA (400) si un `mcp_servers` no responde, así
 * que uno caído tumbaría a todos los agentes que lo usan. Cualquier respuesta < 500 cuenta como
 * vivo: un 401 o 405 a un `initialize` sin auth igual prueba que hay un server del otro lado.
 */
async function probeMcp(url: string, authorizationToken?: string): Promise<string | undefined> {
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        ...(authorizationToken ? { authorization: `Bearer ${authorizationToken}` } : {}),
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2025-06-18',
          capabilities: {},
          clientInfo: { name: 'ia-flow-runner-v2', version: '0' },
        },
      }),
      signal: AbortSignal.timeout(10_000),
    })
    await res.body?.cancel()
    return res.status >= 500 ? `HTTP ${res.status}` : undefined
  } catch (err) {
    return (err as Error).message
  }
}

/** Por qué un servidor no está (o `undefined` si responde). Uno propio (`hosted`) se prueba contra
 *  su proceso, sin auth — el bearer lo valida el runner —, no contra su URL pública: es este mismo
 *  runner, que al resolver el catálogo todavía no escucha. */
async function probeEntry(
  entry: McpEntry,
  url: string,
  token: string | undefined,
  hostedUpstream: (id: string) => string | undefined,
): Promise<string | undefined> {
  const hosted = entry.config.hosted
  if (!hosted) {
    const down = await probeMcp(url, token)
    return down ? ` no responde (${down})` : undefined
  }
  const local = hostedUpstream(hosted)
  if (!local) return `: el mcpHost "${hosted}" no está publicado`
  const down = await probeMcp(local)
  return down ? ` no responde (${down})` : undefined
}

/** Los servidores que responden, por id. Uno caído o sin su secreto queda en `warnings` y fuera
 *  del catálogo: el agente que lo nombra corre sin él. */
export async function resolveMcpCatalog(
  entries: McpEntry[],
  auth: GithubAuth,
  warnings: string[],
  /** La URL local de un `mcpHost` (`config.hosted`): contra ella se prueba el servidor. */
  hostedUpstream: (id: string) => string | undefined = () => undefined,
): Promise<Record<string, McpServerRef>> {
  const resolveSecret = async (name: string) => {
    if (name === 'GITHUB_TOKEN') return auth.getToken()
    const value = process.env[name]
    if (value == null || value === '') throw new Error(`falta la env var "${name}"`)
    return value
  }
  const catalog: Record<string, McpServerRef> = {}
  for (const entry of entries) {
    if (entry.config.type !== 'http' || !entry.config.url) {
      warnings.push(`mcp "${entry.id}": type ${entry.config.type} no se conecta desde este runner`)
      continue
    }
    try {
      const url = await interpolate(entry.config.url, resolveSecret)
      const tokenTemplate = entry.config.authorizationToken
      const token = tokenTemplate ? await interpolate(tokenTemplate, resolveSecret) : undefined
      const down = await probeEntry(entry, url, token, hostedUpstream)
      if (down) {
        warnings.push(`mcp "${entry.id}"${down} — los agentes corren sin él`)
        continue
      }
      // El token se vuelve a resolver en cada request (el provider acepta una función): el
      // installation token de GITHUB_TOKEN vence a la hora, y el servidor vive más que eso. Con
      // `force` (el servidor rechazó el que tenía) se descarta el de la caché y se pide otro.
      catalog[entry.id] = {
        id: entry.id,
        config: {
          url,
          ...(tokenTemplate
            ? {
                authorizationToken: (options?: { force?: boolean }) => {
                  if (options?.force) auth.invalidate?.()
                  return interpolate(tokenTemplate, resolveSecret)
                },
              }
            : {}),
        },
      }
    } catch (err) {
      warnings.push(`mcp "${entry.id}" sin conectar: ${(err as Error).message}`)
    }
  }
  return catalog
}
