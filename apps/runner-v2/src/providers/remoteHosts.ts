/**
 * Del lado del runner, los hosts remotos (`@ia-flow/provider-remote`): se suscriben a la API del
 * runner (`/v1/hosts/*`, con IA_FLOW_HOST_TOKEN) y aparecen en el `providerRegistry` como
 * `remote:<name>`; cada corrida que toman se espera en su canal (`/v1/runs/<token>/*`). Montado en
 * el mismo puerto que los webhooks: el runner ya es público.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { Readable } from 'node:stream'
import type { ReadableStream as NodeReadableStream } from 'node:stream/web'
import { providerRegistry } from '@ia-flow/agent-engine'
import {
  GithubHostIdentity,
  type HostInfo,
  RemoteHub,
  type RemoteHubOptions,
} from '@ia-flow/provider-remote'
import { type HostResources, MachineResourcesSchema } from '@ia-flow/shared'
import type { RunnerConfig } from '../config/RunnerConfig.js'

/** `hosts.github` de runner.yaml. */
export type HostsGithub = NonNullable<RunnerConfig['hosts']['github']>

/** `onTelemetry`: lo que exportan los hosts (ver `hostTelemetry.ts`). `github`: los hosts con
 *  identidad de GitHub (`hosts.github`), junto al token compartido. */
export function mountRemoteHosts(
  onTelemetry?: RemoteHubOptions['onTelemetry'],
  token = process.env.IA_FLOW_HOST_TOKEN?.trim(),
  github?: HostsGithub,
  mcp: RunnerConfig['mcp'] = [],
): RemoteHub {
  const policies = new Map(mcp.flatMap((entry) => (entry.proxy ? [[entry.id, entry.proxy]] : [])))
  return new RemoteHub({
    registry: providerRegistry,
    token: token || undefined,
    mcpPolicy: (id) => policies.get(id),
    ...(github
      ? {
          identity: new GithubHostIdentity({
            orgs: github.orgs,
            teams: github.teams,
            deny: github.deny,
            ttlMs: github.ttlSeconds * 1_000,
            ...(github.apiUrl ? { apiUrl: github.apiUrl } : {}),
          }),
          identityNamePrefix: github.namePrefix,
        }
      : {}),
    ...(onTelemetry ? { onTelemetry } : {}),
  })
}

/** Los hosts suscritos para `GET /api/resources`: sus lugares y lo último que mandaron de sus
 *  recursos (si no cumple el contrato —otra versión—, sin recursos). */
export function hostResources(hosts: HostInfo[]): HostResources[] {
  return hosts.map((host) => {
    const resources = MachineResourcesSchema.safeParse(host.stats)
    return {
      name: host.name,
      provider: host.provider,
      max_concurrent: host.maxConcurrent,
      running: host.running,
      last_seen: host.lastSeen,
      ...(host.stats && resources.success ? { resources: resources.data } : {}),
    }
  })
}

/** Un handler `fetch` (el del hub) como handler del servidor node de los webhooks: `true` si la
 *  request era suya. */
export function nodeHandler(fetchLike: (req: Request) => Promise<Response | undefined>): {
  handle(req: IncomingMessage, res: ServerResponse): Promise<boolean>
} {
  return {
    async handle(req, res) {
      const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`)
      if (!url.pathname.startsWith('/v1/hosts') && !url.pathname.startsWith('/v1/runs')) {
        return false
      }
      let request: Request
      try {
        request = await toRequest(url, req)
      } catch (error) {
        if (!(error instanceof TooLarge)) throw error
        res.writeHead(413).end()
        return true
      }
      const response = await fetchLike(request)
      if (!response) return false
      res.writeHead(response.status, Object.fromEntries(response.headers.entries()))
      if (!response.body) {
        res.end()
        return true
      }
      // En streaming: el proxy de MCP devuelve streams SSE que viven lo que la sesión. Los headers
      // salen ya (node los guarda hasta el primer byte, y un cliente SSE espera por ellos); si el
      // host se va, se corta hacia el MCP.
      res.flushHeaders()
      const body = Readable.fromWeb(response.body as unknown as NodeReadableStream)
      res.once('close', () => body.destroy())
      body.pipe(res)
      return true
    },
  }
}

/** Lo más que se lee de un request antes de saber de quién es: el hub corta en 5 MB después. */
const MAX_REQUEST_BYTES = 6 * 1024 * 1024

class TooLarge extends Error {}

async function toRequest(url: URL, req: IncomingMessage): Promise<Request> {
  const headers = new Headers()
  for (const [key, value] of Object.entries(req.headers)) {
    if (typeof value === 'string') headers.set(key, value)
  }
  const method = req.method ?? 'GET'
  if (method === 'GET' || method === 'HEAD') return new Request(url, { method, headers })
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    size += (chunk as Buffer).length
    if (size > MAX_REQUEST_BYTES) throw new TooLarge()
    chunks.push(chunk as Buffer)
  }
  return new Request(url, { method, headers, body: Buffer.concat(chunks) })
}

/** Sólo la API de hosts, en `port`: para un evento suelto (`--event`), donde no hay servidor de
 *  webhooks y un agente con `remote:*` igual necesita que su host lo alcance. */
export async function listenHosts(
  hub: RemoteHub,
  port: number,
  log: (line: string) => void,
): Promise<Server> {
  const api = nodeHandler((req) => hub.fetch(req))
  const server = createServer((req, res) => {
    api
      .handle(req, res)
      .then((handled) => {
        if (!handled) res.writeHead(404).end()
      })
      .catch(() => {
        if (!res.headersSent) res.writeHead(500).end()
      })
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, () => resolve())
  })
  log(`→ hosts: la API de hosts escucha en http://localhost:${port}/v1/hosts`)
  return server
}
