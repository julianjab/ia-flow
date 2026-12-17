import type { McpServerRef, Provider } from '@ia-flow/agent-engine'
import { afterEach, describe, expect, it } from 'vitest'
import { HostClient } from '../HostClient.js'
import type { HostIdentity } from '../HostIdentity.js'
import type { HostTask } from '../protocol.js'
import type { RemoteProvider } from '../RemoteProvider.js'
import { makeHub, output, RUNNER, runContext, TOKEN, tool, until, wire } from './fixtures.js'

const identity: HostIdentity = {
  async verify(token) {
    return token === 'gho_alice'
      ? { ok: true, login: 'alice' }
      : { ok: false, status: 401, reason: 'x' }
  },
}

const SERVERS: McpServerRef[] = [
  {
    id: 'github',
    config: { type: 'http', url: 'https://mcp.example.com/x', authorizationToken: 'SECRET' },
  },
]

const clients: HostClient[] = []
const releases: Array<() => void> = []
afterEach(async () => {
  for (const release of releases.splice(0)) release()
  await Promise.all(clients.splice(0).map((client) => client.stop()))
})

function client(
  fetchImpl: typeof fetch,
  options: { name: string; token: string; authScheme?: 'GitHub'; providerType?: string },
  seen?: (task: HostTask) => void,
): HostClient {
  const c = new HostClient({
    runnerUrl: RUNNER,
    maxConcurrent: 1,
    accepts: [],
    retryMs: 10,
    fetchImpl,
    run: async (task, _runner, signal) => {
      seen?.(task)
      await new Promise<void>((resolve) => {
        releases.push(resolve)
        signal.addEventListener('abort', () => resolve())
      })
      return output()
    },
    ...options,
  })
  clients.push(c)
  c.start()
  return c
}

describe('the host declares the type of its provider', () => {
  it('the remote provider exposes it as its kind; without it, no kind', async () => {
    const { hub, registry } = makeHub()
    client(wire(hub), { name: 'typed', token: TOKEN, providerType: 'anthropic-api' })
    client(wire(hub), { name: 'old', token: TOKEN })
    await until(
      () =>
        registry.resolve('remote:typed') !== undefined &&
        registry.resolve('remote:old') !== undefined,
    )
    expect((registry.resolve('remote:typed') as RemoteProvider).kind).toBe('anthropic-api')
    expect((registry.resolve('remote:old') as RemoteProvider).kind).toBeUndefined()
  })

  it('a type is only routing: a shared-token host that claims a type gets the task exactly as before', async () => {
    const { hub, registry } = makeHub()
    let task: HostTask | undefined
    client(wire(hub), { name: 'pod', token: TOKEN, providerType: 'anthropic-api' }, (t) => {
      task = t
    })
    await until(() => registry.resolve('remote:pod') !== undefined)
    const submit = tool('submit_done', () => 'ok', { terminal: true })
    void (registry.resolve('remote:pod') as Provider).run(
      runContext({ tools: [submit], mcpServers: SERVERS }),
    )
    await until(() => task !== undefined)
    // Como cualquier host del token compartido: los MCP resueltos, sin proxy.
    expect(task?.mcpServers).toEqual([{ id: 'github', config: SERVERS[0]?.config }])
    expect(task?.endpoints.mcp).toBeUndefined()
  })

  it('a person host that claims another type still gets no MCP secret: the owner decides that', async () => {
    const { hub, registry } = makeHub({ identity, identityNamePrefix: 'dev-' })
    let task: HostTask | undefined
    client(
      wire(hub),
      { name: 'dev-alice', token: 'gho_alice', authScheme: 'GitHub', providerType: 'claude-cli' },
      (t) => {
        task = t
      },
    )
    await until(() => registry.resolve('remote:dev-alice') !== undefined)
    const submit = tool('submit_done', () => 'ok', { terminal: true })
    void (registry.resolve('remote:dev-alice') as Provider).run(
      runContext({ tools: [submit], mcpServers: SERVERS }),
    )
    await until(() => task !== undefined)
    expect(JSON.stringify(task)).not.toContain('SECRET')
    expect(task?.mcpServers).toEqual([{ id: 'github', config: { type: 'http', proxied: true } }])
  })

  it('a runner that does not know providerType: retries once without it, only for that 400', async () => {
    const { hub, registry } = makeHub()
    const bodies: string[] = []
    // Un runner anterior: rechaza `providerType` como clave desconocida.
    const old = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input)
      if (url.endsWith('/hosts/subscribe')) {
        const body = String(init?.body ?? '')
        bodies.push(body)
        if (body.includes('providerType')) {
          return Response.json({ error: 'Unrecognized key: "providerType"' }, { status: 400 })
        }
      }
      return wire(hub)(input, init)
    }) as typeof fetch
    client(old, { name: 'laptop', token: TOKEN, providerType: 'claude-cli' })
    await until(() => registry.resolve('remote:laptop') !== undefined)
    expect(bodies.map((b) => JSON.parse(b).providerType)).toEqual(['claude-cli', undefined])
  })

  it('another 400 is not retried without the type (no silent downgrade, no loop)', async () => {
    const calls: string[] = []
    const broken = (async (input: string | URL | Request, init?: RequestInit) => {
      if (String(input).endsWith('/hosts/subscribe')) {
        calls.push(String(init?.body ?? ''))
        return Response.json({ error: 'name: inválido' }, { status: 400 })
      }
      return new Response('{}', { status: 404 })
    }) as typeof fetch
    client(broken, { name: 'laptop', token: TOKEN, providerType: 'claude-cli' })
    await until(() => calls.length >= 3)
    // Reintenta como cualquier fallo de suscripción, pero siempre con el tipo.
    expect(calls.every((body) => JSON.parse(body).providerType === 'claude-cli')).toBe(true)
  })

  it('the runner rejects a malformed type', async () => {
    const { hub } = makeHub()
    const res = await wire(hub)(`${RUNNER}/v1/hosts/subscribe`, {
      method: 'POST',
      headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'laptop', providerType: 'Claude CLI; rm -rf' }),
    })
    expect(res.status).toBe(400)
  })
})
