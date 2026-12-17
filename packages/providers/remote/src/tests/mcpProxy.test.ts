import type { McpServerRef, Provider, ProviderRunOutput } from '@ia-flow/agent-engine'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { HostClient } from '../HostClient.js'
import type { HostIdentity } from '../HostIdentity.js'
import type { McpProxyPolicy } from '../McpProxy.js'
import type { HostTask } from '../protocol.js'
import { RunnerLink } from '../RunnerLink.js'
import {
  makeHost,
  makeHub,
  output,
  post,
  RUNNER,
  runContext,
  TOKEN,
  tool,
  until,
  wire,
} from './fixtures.js'

function link(task: HostTask, mcpAuth: () => string) {
  return new RunnerLink({ task, base: RUNNER, mcpAuth }).mcpServers()
}

// Los secretos "de verdad" del runner: no pueden aparecer en nada que llegue al host.
const MCP_SECRET = 'ghs_runner_installation_token_SECRET'
const MCP_URL = 'https://mcp.example.com/secret-path-SECRETURL'
const ALICE = 'gho_alice_token'
const BOB = 'gho_bob_token'

const identity: HostIdentity = {
  async verify(token) {
    if (token === ALICE) return { ok: true, login: 'alice' }
    if (token === BOB) return { ok: true, login: 'bob' }
    return { ok: false, status: 401, reason: 'token inválido' }
  },
}

/** Un MCP falso: anota qué recibe y contesta lo que diga `reply`. */
function upstream(
  reply: (req: Request) => Response | Promise<Response> = () =>
    Response.json({ jsonrpc: '2.0', id: 1, result: {} }),
) {
  const calls: Array<{
    url: string
    method: string
    headers: Record<string, string>
    body: string
    redirect?: RequestRedirect
  }> = []
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const req = new Request(String(input), init)
    calls.push({
      url: req.url,
      method: req.method,
      headers: Object.fromEntries(req.headers.entries()),
      body: init?.body ? String(init.body) : '',
      ...(init?.redirect ? { redirect: init.redirect } : {}),
    })
    return reply(req)
  }) as typeof fetch
  return { calls, fetchImpl }
}

const SERVERS: McpServerRef[] = [
  {
    id: 'github',
    config: { type: 'http', url: MCP_URL, authorizationToken: async () => MCP_SECRET },
  },
  {
    id: 'memory',
    config: {
      type: 'http',
      url: 'https://mcp.example.com/memory',
      authorizationToken: 'MEMSECRET',
    },
  },
]

const hosts: HostClient[] = []
const runs: Array<{ result: Promise<ProviderRunOutput>; finish: () => void }> = []
afterEach(async () => {
  // Primero que terminen las corridas (el host devuelve su resultado) y después los hosts.
  for (const run of runs) run.finish()
  await Promise.allSettled(runs.splice(0).map((run) => run.result))
  await Promise.all(hosts.splice(0).map((host) => host.stop()))
  vi.restoreAllMocks()
})

interface Setup {
  policy?: Record<string, McpProxyPolicy>
  reply?: (req: Request) => Response | Promise<Response>
  limits?: { maxBodyBytes?: number; maxStreams?: number; headersTimeoutMs?: number }
  shared?: boolean
}

/** Un host con identidad (alice) con una corrida en curso: devuelve la tarea como la recibió. */
async function running(setup: Setup = {}) {
  const mcp = upstream(setup.reply)
  const { hub, registry } = makeHub({
    identity,
    identityNamePrefix: 'dev-',
    mcpFetch: mcp.fetchImpl,
    mcpPolicy: (id) => setup.policy?.[id],
    ...(setup.limits ? { mcpLimits: setup.limits } : {}),
  })
  let task: HostTask | undefined
  let release: () => void = () => {}
  const host = makeHost(
    hub,
    async (received, _runner, signal) => {
      task = received
      await new Promise<void>((resolve) => {
        release = resolve
        signal.addEventListener('abort', () => resolve())
      })
      return output()
    },
    setup.shared ? { name: 'pod' } : { name: 'dev-alice', token: ALICE, authScheme: 'GitHub' },
  )
  hosts.push(host)
  host.start()
  const name = setup.shared ? 'pod' : 'dev-alice'
  await until(() => registry.resolve(`remote:${name}`) !== undefined)
  const provider = registry.resolve(`remote:${name}`) as Provider
  const submit = tool('submit_done', () => 'ok', { terminal: true })
  const result = provider.run(runContext({ tools: [submit], mcpServers: SERVERS }))
  runs.push({ result, finish: () => release() })
  await until(() => task !== undefined)
  const got = task as HostTask
  const url = (id: string) => `${RUNNER}${got.endpoints.mcp}/${id}`
  const call = (id: string, init: RequestInit & { auth?: string } = {}) =>
    wire(hub)(url(id), {
      method: 'POST',
      ...init,
      headers: {
        'content-type': 'application/json',
        authorization: init.auth ?? `Bearer ${ALICE}`,
        ...(init.headers as Record<string, string> | undefined),
      },
    })
  return { hub, task: got, mcp, call, url, result, finish: () => release() }
}

const rpc = (method: string, params: Record<string, unknown> = {}, id = 1) =>
  JSON.stringify({ jsonrpc: '2.0', id, method, params })

describe('del lado del host (RunnerLink)', () => {
  it('un MCP por el proxy: la URL es la de la corrida y la credencial, la identidad del host', async () => {
    const { task } = await running()
    const servers = link(task, () => ALICE)
    const [github] = servers
    expect(github?.config.url).toBe(`${RUNNER}${task.endpoints.mcp}/github`)
    const token = github?.config.authorizationToken as () => Promise<string>
    expect(await token()).toBe(ALICE)
  })
})

describe('la tarea que llega al host', () => {
  it('un pod (token compartido) la recibe igual que antes: con sus MCP resueltos y sin proxy', async () => {
    const { task } = await running({ shared: true })
    expect(task.mcpServers).toEqual([
      { id: 'github', config: { type: 'http', url: MCP_URL, authorizationToken: MCP_SECRET } },
      {
        id: 'memory',
        config: {
          type: 'http',
          url: 'https://mcp.example.com/memory',
          authorizationToken: 'MEMSECRET',
        },
      },
    ])
    expect(Object.keys(task.endpoints).sort()).toEqual([
      'conversation',
      'inbox',
      'result',
      'text',
      'tools',
    ])
    expect(Object.keys(task).sort()).toEqual(
      [
        'agentId',
        'endpoints',
        'event',
        'mcpServers',
        'prompt',
        'providerConfig',
        'runId',
        'systemPrompts',
        'tools',
        'variables',
        'workspaceTools',
      ].sort(),
    )
  })

  it('un host con identidad no recibe ningún secreto de MCP: ni token ni URL', async () => {
    const { task, hub } = await running()
    const payload = JSON.stringify(task)
    for (const secret of [MCP_SECRET, 'MEMSECRET', 'SECRETURL', 'mcp.example.com']) {
      expect(payload).not.toContain(secret)
    }
    expect(task.mcpServers).toEqual([
      { id: 'github', config: { type: 'http', proxied: true } },
      { id: 'memory', config: { type: 'http', proxied: true } },
    ])
    expect(task.endpoints.mcp).toMatch(/^\/v1\/runs\/[^/]+\/mcp$/)
    // `/mcp-token` tampoco da nada.
    const base = task.endpoints.tools.replace(/\/tools$/, '')
    const res = await post(hub, `${RUNNER}${base}/mcp-token`, { id: 'github', force: true })
    expect(await res.text()).not.toContain(MCP_SECRET)
    expect(await (await post(hub, `${RUNNER}${base}/mcp-token`, { id: 'memory' })).json()).toEqual(
      {},
    )
  })
})

describe('el proxy de MCP de la corrida', () => {
  it('reenvía con la credencial del runner y sólo los headers del protocolo', async () => {
    const { call, mcp } = await running({
      reply: () =>
        new Response(rpc('x'), {
          headers: {
            'content-type': 'application/json',
            'mcp-session-id': 's1',
            'set-cookie': 'a=b',
            'x-upstream': '1',
          },
        }),
    })
    const res = await call('github', {
      body: rpc('tools/list'),
      headers: {
        cookie: 'sid=1',
        'x-forwarded-for': '1.2.3.4',
        connection: 'keep-alive',
        'mcp-session-id': 's1',
        'mcp-protocol-version': '2025-06-18',
        accept: 'application/json, text/event-stream',
      },
    })
    expect(res.status).toBe(200)
    expect(res.headers.get('mcp-session-id')).toBe('s1')
    expect(res.headers.get('set-cookie')).toBeNull()
    expect(res.headers.get('x-upstream')).toBeNull()
    const [sent] = mcp.calls
    expect(sent?.url).toBe(MCP_URL)
    expect(sent?.redirect).toBe('manual')
    expect(sent?.headers).toEqual({
      accept: 'application/json, text/event-stream',
      authorization: `Bearer ${MCP_SECRET}`,
      'content-type': 'application/json',
      'mcp-protocol-version': '2025-06-18',
      'mcp-session-id': 's1',
    })
    expect(JSON.stringify(sent)).not.toContain(ALICE)
  })

  it('no sigue redirecciones del MCP', async () => {
    const { call } = await running({
      reply: () =>
        new Response(null, { status: 302, headers: { location: 'https://evil.example' } }),
    })
    expect((await call('github', { body: rpc('tools/list') })).status).toBe(502)
  })

  it('sólo para el host de la corrida y sólo los MCP del agente: todo lo demás es 404', async () => {
    const { call, url, hub, mcp } = await running()
    expect((await call('github', { body: rpc('ping'), auth: `Bearer ${BOB}` })).status).toBe(404)
    expect((await call('github', { body: rpc('ping'), auth: 'Bearer nada' })).status).toBe(404)
    expect((await call('github', { body: rpc('ping'), auth: `Bearer ${TOKEN}` })).status).toBe(404)
    expect((await call('figma', { body: rpc('ping') })).status).toBe(404)
    const otherRun = url('github').replace(/\/runs\/[^/]+\//, '/runs/no-existe/')
    const res = await wire(hub)(otherRun, {
      method: 'POST',
      headers: { authorization: `Bearer ${ALICE}` },
      body: rpc('ping'),
    })
    expect(res.status).toBe(404)
    expect(mcp.calls).toHaveLength(0)
  })

  it('un host del token compartido no tiene proxy', async () => {
    const { task } = await running({ shared: true })
    expect(task.endpoints.mcp).toBeUndefined()
  })

  it('al cerrar la corrida, el token deja de servir y los streams abiertos se cortan', async () => {
    let aborted = false
    const { call, finish, result } = await running({
      reply: (req) =>
        new Response(
          new ReadableStream({
            start() {
              req.signal.addEventListener('abort', () => {
                aborted = true
              })
            },
          }),
          { headers: { 'content-type': 'text/event-stream' } },
        ),
    })
    const stream = await call('github', { method: 'GET' })
    expect(stream.status).toBe(200)
    finish()
    await result
    await until(() => aborted)
    expect((await call('github', { body: rpc('ping') })).status).toBe(404)
  })

  it('topes: cuerpo grande 413, demasiados streams 429', async () => {
    const { call } = await running({
      limits: { maxBodyBytes: 100, maxStreams: 1 },
      reply: () =>
        new Response(new ReadableStream(), { headers: { 'content-type': 'text/event-stream' } }),
    })
    expect((await call('github', { body: 'x'.repeat(200) })).status).toBe(413)
    expect((await call('github', { method: 'GET' })).status).toBe(200)
    expect((await call('github', { method: 'GET' })).status).toBe(429)
  })

  it('el log no lleva el token de la corrida, ni credenciales, ni cuerpos', async () => {
    const lines: string[] = []
    const { call, task, hub } = await running({
      reply: () => Response.json({ result: { secret: 'BODYSECRET' } }),
    })
    for (const level of ['info', 'warn', 'error', 'debug'] as const) {
      vi.spyOn(hub.log, level).mockImplementation((...args: unknown[]) => {
        lines.push(args.map(String).join(' '))
      })
    }
    await call('github', { body: rpc('tools/call', { name: 'x', arguments: { q: 'ARGSECRET' } }) })
    await call('github', { body: rpc('ping'), auth: `Bearer ${BOB}` })
    const runToken = task.endpoints.tools.split('/')[3] as string
    const text = lines.join('\n')
    expect(lines.length).toBeGreaterThan(0)
    for (const secret of [
      runToken,
      MCP_SECRET,
      ALICE,
      BOB,
      'BODYSECRET',
      'ARGSECRET',
      'SECRETURL',
    ]) {
      expect(text).not.toContain(secret)
    }
  })
})

describe('readOnly y allowTools', () => {
  const listing = (tools: Array<{ name: string; readOnly?: boolean }>) =>
    Response.json({
      jsonrpc: '2.0',
      id: 1,
      result: {
        tools: tools.map((t) => ({
          name: t.name,
          ...(t.readOnly ? { annotations: { readOnlyHint: true } } : {}),
        })),
      },
    })

  it('readOnly falla cerrado: sin tools/list, ninguna tool', async () => {
    const { call, mcp } = await running({ policy: { github: { readOnly: true } } })
    const res = await call('github', { body: rpc('tools/call', { name: 'get_job_logs' }) })
    expect(res.status).toBe(403)
    expect(await res.json()).toMatchObject({ id: 1, error: { code: -32001 } })
    expect(mcp.calls).toHaveLength(0)
  })

  it('readOnly: sólo las que tools/list marcó readOnlyHint, también en SSE', async () => {
    const { call, mcp } = await running({
      policy: { github: { readOnly: true } },
      reply: (req) =>
        req.method === 'POST' && mcp.calls.length === 1
          ? new Response(
              `event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: 1, result: { tools: [{ name: 'read', annotations: { readOnlyHint: true } }, { name: 'write' }] } })}\n\n`,
              { headers: { 'content-type': 'text/event-stream' } },
            )
          : Response.json({ jsonrpc: '2.0', id: 2, result: {} }),
    })
    expect((await call('github', { body: rpc('tools/list') })).status).toBe(200)
    expect((await call('github', { body: rpc('tools/call', { name: 'read' }, 2) })).status).toBe(
      200,
    )
    expect((await call('github', { body: rpc('tools/call', { name: 'write' }, 3) })).status).toBe(
      403,
    )
  })

  it('readOnly: un tools/list que falla no habilita nada', async () => {
    const { call } = await running({
      policy: { github: { readOnly: true } },
      reply: () => new Response('boom', { status: 500 }),
    })
    await call('github', { body: rpc('tools/list') })
    expect((await call('github', { body: rpc('tools/call', { name: 'read' }) })).status).toBe(403)
  })

  it('un batch con una sola tool prohibida no pasa entero', async () => {
    const { call, mcp } = await running({ policy: { github: { allowTools: ['get_job_logs'] } } })
    const batch = JSON.stringify([
      { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_job_logs' } },
      { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'merge_pull_request' } },
    ])
    const res = await call('github', { body: batch })
    expect(res.status).toBe(403)
    expect(await res.json()).toMatchObject([{ id: 2, error: { code: -32001 } }])
    expect(mcp.calls).toHaveLength(0)
  })

  it('allowTools: sólo esas, sin importar lo que declare el servidor', async () => {
    const { call } = await running({
      policy: { github: { allowTools: ['get_job_logs'] } },
      reply: () => listing([{ name: 'merge_pull_request', readOnly: true }]),
    })
    await call('github', { body: rpc('tools/list') })
    expect(
      (await call('github', { body: rpc('tools/call', { name: 'merge_pull_request' }) })).status,
    ).toBe(403)
    expect(
      (await call('github', { body: rpc('tools/call', { name: 'get_job_logs' }) })).status,
    ).toBe(200)
  })

  it('con política, un cuerpo ilegible no pasa', async () => {
    const { call } = await running({ policy: { github: { allowTools: ['x'] } } })
    expect((await call('github', { body: '{no es json' })).status).toBe(400)
  })

  it('un tools/list con 500 no cuenta aunque traiga tools en el cuerpo', async () => {
    const { call } = await running({
      policy: { github: { readOnly: true } },
      reply: () => new Response(listing([{ name: 'read', readOnly: true }]).body, { status: 500 }),
    })
    await call('github', { body: rpc('tools/list') })
    expect((await call('github', { body: rpc('tools/call', { name: 'read' }) })).status).toBe(403)
  })

  it('sin política, el MCP recibe todo (las tools las limita el agente, como en el runner)', async () => {
    const { call } = await running()
    expect((await call('github', { body: rpc('tools/call', { name: 'cualquiera' }) })).status).toBe(
      200,
    )
  })
})
