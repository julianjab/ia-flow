import type { McpServerRef, Provider, ProviderRunOutput } from '@ia-flow/agent-engine'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { HostClient } from '../HostClient.js'
import type { HostIdentity } from '../HostIdentity.js'
import type { McpProxyPolicy } from '../McpProxy.js'
import type { HostTask } from '../protocol.js'
import { RemoteRun } from '../RemoteRun.js'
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

interface UpstreamCall {
  url: string
  method: string
  headers: Record<string, string>
  body: string
  redirect?: RequestRedirect
}

/** Un MCP falso: anota qué recibe y contesta lo que diga `reply`. */
function upstream(
  reply: (req: Request, call: number) => Response | Promise<Response> = () =>
    Response.json({ jsonrpc: '2.0', id: 1, result: {} }),
) {
  const calls: UpstreamCall[] = []
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const req = new Request(String(input), init)
    calls.push({
      url: req.url,
      method: req.method,
      headers: Object.fromEntries(req.headers.entries()),
      body: init?.body ? String(init.body) : '',
      ...(init?.redirect ? { redirect: init.redirect } : {}),
    })
    return reply(req, calls.length)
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
const releases: Array<() => void> = []
const results: Array<Promise<ProviderRunOutput>> = []
afterEach(async () => {
  // Primero que terminen las corridas (el host devuelve su resultado) y después los hosts.
  for (const release of releases.splice(0)) release()
  await Promise.allSettled(results.splice(0))
  await Promise.all(hosts.splice(0).map((host) => host.stop()))
  vi.restoreAllMocks()
})

interface Setup {
  policy?: Record<string, McpProxyPolicy>
  reply?: (req: Request, call: number) => Response | Promise<Response>
  limits?: { maxBodyBytes?: number; maxStreams?: number; headersTimeoutMs?: number }
  shared?: boolean
  runs?: number
}

interface Received {
  task: HostTask
  /** Con qué se presenta el host ante el proxy (su sesión), como se lo dio `HostClient`. */
  auth: string
  finish: () => void
  result: Promise<ProviderRunOutput>
}

/** Un host con identidad (alice) con `runs` corridas en curso, cada una como la recibió el host. */
async function running(setup: Setup = {}) {
  const mcp = upstream(setup.reply)
  const { hub, registry } = makeHub({
    identity,
    identityNamePrefix: 'dev-',
    mcpFetch: mcp.fetchImpl,
    mcpPolicy: (id) => setup.policy?.[id],
    ...(setup.limits ? { mcpLimits: setup.limits } : {}),
  })
  const received: Array<Omit<Received, 'result'>> = []
  const host = makeHost(
    hub,
    async (task, runner, signal) => {
      await new Promise<void>((resolve) => {
        received.push({ task, auth: runner.mcpAuth?.() ?? '', finish: resolve })
        releases.push(resolve)
        signal.addEventListener('abort', () => resolve())
      })
      return output()
    },
    setup.shared
      ? { name: 'pod', maxConcurrent: 4 }
      : { name: 'dev-alice', token: ALICE, authScheme: 'GitHub', maxConcurrent: 4 },
  )
  hosts.push(host)
  host.start()
  const name = setup.shared ? 'pod' : 'dev-alice'
  await until(() => registry.resolve(`remote:${name}`) !== undefined)
  const provider = registry.resolve(`remote:${name}`) as Provider
  const submit = tool('submit_done', () => 'ok', { terminal: true })
  const runs: Received[] = []
  for (let i = 0; i < (setup.runs ?? 1); i++) {
    const result = provider.run(runContext({ tools: [submit], mcpServers: SERVERS }))
    results.push(result)
    await until(() => received.length > i)
    runs.push({ ...(received[i] as Omit<Received, 'result'>), result })
  }
  const [first] = runs as [Received]
  const url = (run: Received, id: string) => `${RUNNER}${run.task.endpoints.mcp}/${id}`
  const call = (id: string, init: RequestInit & { auth?: string; run?: Received } = {}) =>
    wire(hub)(url(init.run ?? first, id), {
      method: 'POST',
      ...init,
      headers: {
        'content-type': 'application/json',
        authorization: init.auth ?? `Bearer ${(init.run ?? first).auth}`,
        ...(init.headers as Record<string, string> | undefined),
      },
    })
  return { hub, mcp, call, url, runs, ...first }
}

const rpc = (method: string, params: Record<string, unknown> = {}, id = 1) =>
  JSON.stringify({ jsonrpc: '2.0', id, method, params })

describe('del lado del host', () => {
  it('RunnerLink: la URL es la del proxy de la corrida y la credencial, la sesión del host', async () => {
    const { task, auth } = await running()
    expect(auth).toMatch(/^[0-9a-f-]{36}$/)
    const [github] = new RunnerLink({ task, base: RUNNER, mcpAuth: () => auth }).mcpServers()
    expect(github?.config.url).toBe(`${RUNNER}${task.endpoints.mcp}/github`)
    const token = github?.config.authorizationToken as () => Promise<string>
    expect(await token()).toBe(auth)
    // El token de GitHub del host no llega a la config de MCP del agente.
    expect(JSON.stringify(github)).not.toContain(ALICE)
  })
})

describe('la tarea que llega al host', () => {
  it('un pod (token compartido) la recibe igual que antes: con sus MCP resueltos y sin proxy', async () => {
    const { task, auth } = await running({ shared: true })
    expect(auth).toBe('')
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
    const base = task.endpoints.tools.replace(/\/tools$/, '')
    const res = await post(hub, `${RUNNER}${base}/mcp-token`, { id: 'github', force: true })
    expect(await res.text()).not.toContain(MCP_SECRET)
    expect(await (await post(hub, `${RUNNER}${base}/mcp-token`, { id: 'memory' })).json()).toEqual(
      {},
    )
  })

  it('TOCTOU: si el host cambió de dueño entre armar la tarea y entregarla, no se entrega', async () => {
    const { hub } = await running()
    const remote = new RemoteRun({ agentId: 'x', tools: [], parent: {} as never })
    const task = { runId: 'r' } as HostTask
    // La tarea se armó para un host del token compartido; ahora el nombre es de alice.
    const end = await hub.dispatch('dev-alice', task, remote, 1, 'token')
    expect(end).toMatchObject({ kind: 'lost', reason: expect.stringContaining('cambió de dueño') })
    // Sin saber de quién era el host al armarla, tampoco.
    const unknown = await hub.dispatch('dev-alice', task, remote, 1, undefined)
    expect(unknown).toMatchObject({ kind: 'lost' })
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
    })
  })

  it('mcp-session-id: sólo pasa una sesión que el MCP emitió en ESTA corrida', async () => {
    const { call, mcp, runs } = await running({
      runs: 2,
      reply: (_req, n) =>
        Response.json(
          { jsonrpc: '2.0', id: 1, result: {} },
          { headers: { 'mcp-session-id': `s${n}` } },
        ),
    })
    const [one, two] = runs as [Received, Received]
    await call('github', { body: rpc('initialize'), run: one }) // el MCP emite s1 para la corrida 1
    await call('github', { body: rpc('ping'), run: two, headers: { 'mcp-session-id': 's1' } })
    expect(mcp.calls[1]?.headers['mcp-session-id']).toBeUndefined()
    await call('github', { body: rpc('ping'), run: one, headers: { 'mcp-session-id': 's1' } })
    expect(mcp.calls[2]?.headers['mcp-session-id']).toBe('s1')
  })

  it('si el host se vuelve a suscribir a mitad de la corrida, la sesión de la corrida sigue valiendo', async () => {
    const { call, hub, auth } = await running()
    // Una resuscripción del mismo dueño (se cortó la red): el hub le da una sesión nueva.
    const res = await wire(hub)(`${RUNNER}/v1/hosts/subscribe`, {
      method: 'POST',
      headers: { authorization: `GitHub ${ALICE}`, 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'dev-alice', maxConcurrent: 4 }),
    })
    const { session } = (await res.json()) as { session: string }
    expect(session).not.toBe(auth)
    expect((await call('github', { body: rpc('ping') })).status).toBe(200) // la de la corrida
    expect((await call('github', { body: rpc('ping'), auth: `Bearer ${session}` })).status).toBe(
      200,
    )
  })

  it('no sigue redirecciones del MCP', async () => {
    const { call } = await running({
      reply: () =>
        new Response(null, { status: 302, headers: { location: 'https://evil.example' } }),
    })
    expect((await call('github', { body: rpc('tools/list') })).status).toBe(502)
  })

  it('sólo para la sesión del host de la corrida y sólo los MCP del agente', async () => {
    const { call, mcp, runs } = await running({ runs: 2 })
    const [, two] = runs as [Received, Received]
    const statuses = [
      // ni el token de GitHub del host, ni el de otro, ni el compartido, ni nada
      (await call('github', { body: rpc('ping'), auth: `Bearer ${ALICE}` })).status,
      (await call('github', { body: rpc('ping'), auth: `GitHub ${BOB}` })).status,
      (await call('github', { body: rpc('ping'), auth: `Bearer ${TOKEN}` })).status,
      (await call('github', { body: rpc('ping'), auth: '' })).status,
      // un id que el agente no declara, o mal codificado
      (await call('figma', { body: rpc('ping') })).status,
      (await call('%zz', { body: rpc('ping') })).status,
    ]
    expect(statuses).toEqual([404, 404, 404, 404, 404, 404])
    // Las dos corridas son del mismo host: con su sesión, cada una por su ruta.
    expect((await call('github', { body: rpc('ping'), run: two })).status).toBe(200)
    expect(mcp.calls).toHaveLength(1)
  })

  it('el token de corrida de otro host (real, en curso) no sirve con otra sesión', async () => {
    const mcp = upstream()
    const { hub, registry } = makeHub({
      identity,
      identityNamePrefix: 'dev-',
      mcpFetch: mcp.fetchImpl,
    })
    const seen = new Map<string, { task: HostTask; auth: string }>()
    for (const [name, token] of [
      ['dev-alice', ALICE],
      ['dev-bob', BOB],
    ] as const) {
      const host = makeHost(
        hub,
        async (task, runner, signal) => {
          seen.set(name, { task, auth: runner.mcpAuth?.() ?? '' })
          await new Promise<void>((resolve) => {
            releases.push(resolve)
            signal.addEventListener('abort', () => resolve())
          })
          return output()
        },
        { name, token, authScheme: 'GitHub' },
      )
      hosts.push(host)
      host.start()
      await until(() => registry.resolve(`remote:${name}`) !== undefined)
      const submit = tool('submit_done', () => 'ok', { terminal: true })
      results.push(
        (registry.resolve(`remote:${name}`) as Provider).run(
          runContext({ tools: [submit], mcpServers: SERVERS }),
        ),
      )
      await until(() => seen.has(name))
    }
    const alice = seen.get('dev-alice') as { task: HostTask; auth: string }
    const bob = seen.get('dev-bob') as { task: HostTask; auth: string }
    const hit = (run: { task: HostTask }, auth: string) =>
      wire(hub)(`${RUNNER}${run.task.endpoints.mcp}/github`, {
        method: 'POST',
        headers: { authorization: `Bearer ${auth}`, 'content-type': 'application/json' },
        body: rpc('ping'),
      })
    expect((await hit(alice, bob.auth)).status).toBe(404)
    expect((await hit(bob, alice.auth)).status).toBe(404)
    expect(mcp.calls).toHaveLength(0)
    expect((await hit(alice, alice.auth)).status).toBe(200)
    expect((await hit(bob, bob.auth)).status).toBe(200)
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

  it('si la corrida se cierra mientras espera al MCP, no devuelve nada', async () => {
    let answer: (r: Response) => void = () => {}
    const { call, finish, result } = await running({
      reply: () => new Promise<Response>((resolve) => (answer = resolve)),
    })
    const pending = call('github', { body: rpc('ping') })
    await until(() => true)
    finish()
    await result
    answer(Response.json({ secret: 'TARDE' }))
    const res = await pending
    expect(res.status).not.toBe(200)
    expect(await res.text()).not.toContain('TARDE')
  })

  it('topes: cuerpo grande 413, demasiados streams 429, también en paralelo', async () => {
    const { call } = await running({
      limits: { maxBodyBytes: 100, maxStreams: 1 },
      reply: () =>
        new Response(new ReadableStream(), { headers: { 'content-type': 'text/event-stream' } }),
    })
    expect((await call('github', { body: 'x'.repeat(200) })).status).toBe(413)
    const parallel = await Promise.all([
      call('github', { method: 'GET' }),
      call('github', { method: 'GET' }),
    ])
    expect(parallel.map((r) => r.status).sort()).toEqual([200, 429])
  })

  it('el log no lleva el token de la corrida, ni credenciales, ni cuerpos, ni saltos de línea', async () => {
    const lines: string[] = []
    const { call, task, hub, auth } = await running({
      reply: () => Response.json({ result: { secret: 'BODYSECRET' } }),
    })
    for (const level of ['info', 'warn', 'error', 'debug'] as const) {
      vi.spyOn(hub.log, level).mockImplementation((...args: unknown[]) => {
        lines.push(args.map(String).join(' '))
      })
    }
    await call('github', { body: rpc('tools/call', { name: 'x', arguments: { q: 'ARGSECRET' } }) })
    await call('github', { body: rpc('ping\nFORJADO'), auth: `Bearer ${BOB}` })
    await call('github', { body: rpc('ping\nFORJADO') })
    const runToken = task.endpoints.tools.split('/')[3] as string
    const text = lines.join('\n')
    expect(lines.length).toBeGreaterThan(0)
    for (const secret of [
      runToken,
      auth,
      MCP_SECRET,
      ALICE,
      BOB,
      'BODYSECRET',
      'ARGSECRET',
      'SECRETURL',
    ]) {
      expect(text).not.toContain(secret)
    }
    expect(lines.every((line) => !line.includes('\n'))).toBe(true)
  })
})

describe('el cuerpo que llega al MCP', () => {
  it('es el JSON ya parseado, no el crudo: dos parsers no pueden leer cosas distintas', async () => {
    const { call, mcp } = await running({ policy: { github: { allowTools: ['get_job_logs'] } } })
    // Clave repetida: JSON.parse se queda con la última; lo que se reenvía es eso, re-serializado.
    const raw =
      '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"otra_tool","name":"get_job_logs"}}'
    expect((await call('github', { body: raw })).status).toBe(200)
    expect(mcp.calls[0]?.body).toBe(JSON.stringify(JSON.parse(raw)))
    expect(mcp.calls[0]?.body).not.toContain('otra_tool')
  })

  it('en el mensaje y en los params de tools/call, sólo las claves conocidas: plegado de Go → 400', async () => {
    const { call, mcp } = await running({ policy: { github: { allowTools: ['get_job_logs'] } } })
    const bodies = [
      // `paramſ` (U+017F) pliega a `params` en encoding/json: el servidor leería merge_pr.
      '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"get_job_logs"},"paramſ":{"name":"merge_pr"}}',
      // `argumentſ` dentro de los params.
      '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"get_job_logs","arguments":{},"argumentſ":{"x":1}}}',
      // `K` (U+212A) pliega a `k`; y las variantes de mayúsculas.
      '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"get_job_logs","\u212aind":1}}',
      '{"jsonrpc":"2.0","id":1,"method":"ping","Method":"tools/call","params":{"name":"get_job_logs"}}',
      '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"get_job_logs","NAME":"otra_tool"}}',
      // un tools/call sin params objeto
      '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":[]}',
    ]
    for (const body of bodies) expect((await call('github', { body })).status).toBe(400)
    // Sin política también: el proxy nunca reenvía algo ambiguo.
    const free = await running()
    for (const body of bodies) expect((await free.call('github', { body })).status).toBe(400)
    expect(mcp.calls).toHaveLength(0)
    expect(free.mcp.calls).toHaveLength(0)
  })

  it('lo de adentro de arguments es de la tool: pasa tal cual (ID e id incluidos)', async () => {
    const { call, mcp } = await running({ policy: { github: { allowTools: ['get_job_logs'] } } })
    const args = { ID: 1, id: 2, Repo: 'a', repo: 'b' }
    const res = await call('github', {
      body: rpc('tools/call', { name: 'get_job_logs', arguments: args }),
    })
    expect(res.status).toBe(200)
    expect(JSON.parse(mcp.calls[0]?.body ?? '{}').params.arguments).toEqual(args)
  })

  it('un POST que no es JSON-RPC (no JSON, no objetos, batch vacío): 400', async () => {
    const { call, mcp } = await running()
    for (const body of ['{no es json', '[1,2]', '[]', '"x"']) {
      expect((await call('github', { body })).status).toBe(400)
    }
    expect(mcp.calls).toHaveLength(0)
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
    const { call } = await running({
      policy: { github: { readOnly: true } },
      reply: (req, n) =>
        req.method === 'POST' && n === 1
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

  it('readOnly: un tools/list que falla no habilita nada, aunque traiga tools en el cuerpo', async () => {
    const { call } = await running({
      policy: { github: { readOnly: true } },
      reply: () => new Response(listing([{ name: 'read', readOnly: true }]).body, { status: 500 }),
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

  it('con política, sólo los métodos del ciclo de vida y de tools: el resto falla cerrado', async () => {
    const { call: raw, mcp } = await running({
      policy: { github: { allowTools: ['get_job_logs'] } },
    })
    // Como un cliente de verdad: lee cada respuesta (si no, el lugar del stream no se libera).
    const call = async (...args: Parameters<typeof raw>) => {
      const res = await raw(...args)
      await res.text()
      return res
    }
    for (const method of [
      'resources/read',
      'prompts/get',
      'completion/complete',
      'tasks/get',
      'algo/nuevo',
    ]) {
      expect((await call('github', { body: rpc(method) })).status).toBe(403)
    }
    // Un mensaje sin method que no es una respuesta tampoco.
    expect((await call('github', { body: JSON.stringify({ jsonrpc: '2.0', id: 9 }) })).status).toBe(
      403,
    )
    // Una "notificación" con id es un pedido: no pasa.
    expect((await call('github', { body: rpc('notifications/inventada') })).status).toBe(403)
    expect(mcp.calls).toHaveLength(0)
    for (const method of ['initialize', 'ping', 'tools/list', 'resources/list', 'prompts/list']) {
      expect((await call('github', { body: rpc(method) })).status).toBe(200)
    }
    // Las notificaciones del cliente y sus respuestas a pedidos del servidor (roots, sampling,
    // elicitation) pasan: bloquearlas colgaría la sesión.
    const notification = (method: string) => JSON.stringify({ jsonrpc: '2.0', method })
    for (const body of [
      notification('notifications/initialized'),
      notification('notifications/roots/list_changed'),
      JSON.stringify({ jsonrpc: '2.0', id: 'srv-1', result: { roots: [] } }),
      JSON.stringify({ jsonrpc: '2.0', id: 'srv-2', error: { code: -1, message: 'no' } }),
    ]) {
      expect((await call('github', { body })).status).toBe(200)
    }
  })

  it('sin política, el MCP recibe todo (las tools las limita el agente, como en el runner)', async () => {
    const { call } = await running()
    expect((await call('github', { body: rpc('tools/call', { name: 'cualquiera' }) })).status).toBe(
      200,
    )
    expect((await call('github', { body: rpc('resources/read') })).status).toBe(200)
  })
})
