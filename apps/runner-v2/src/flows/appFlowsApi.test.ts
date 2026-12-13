import { Database } from 'bun:sqlite'
import { afterEach, describe, expect, it } from 'bun:test'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { AppInstallation, FlowInput } from '@ia-flow/shared'
import { ApiRouter } from '../http/ApiRouter.js'
import { SqliteFlowStore } from '../storage/SqliteFlowStore.js'
import { type AppFlowsApiOptions, registerAppFlowRoutes } from './appFlowsApi.js'
import { GithubAppError } from './GithubAppAccess.js'

let server: Server | undefined
afterEach(() => {
  server?.close()
  server = undefined
})

const installs: AppInstallation[] = [
  { id: 1, account: 'acme', account_type: 'Organization', can_admin: true },
  { id: 2, account: 'other', account_type: 'Organization', can_admin: false },
]

const access: AppFlowsApiOptions['access'] = {
  clientId: 'Iv-test',
  exchange: async (code) => {
    if (code !== 'good') throw new GithubAppError(401, 'GitHub no aceptó el login: bad code')
    return { access_token: 'user-token', login: 'ana' }
  },
  installations: async (token) => {
    if (token !== 'user-token') throw new GithubAppError(401, 'El login de GitHub venció')
    return { login: 'ana', installations: installs }
  },
  installation: async (_token, id) => {
    const found = installs.find((i) => i.id === id)
    if (!found) throw new GithubAppError(404, 'Esa instalación no existe o no tienes acceso')
    return found
  },
  repos: async (id) => (id === 1 ? ['acme/api', 'acme/web'] : ['other/x']),
  projects: async () => [],
}

async function start() {
  // Un token de runner configurado: las rutas de la App tienen que andar SIN él.
  const router = new ApiRouter({ token: 'runner-token', log: () => {} })
  const database = new Database(':memory:')
  registerAppFlowRoutes(router, {
    access,
    flowsIn: (scope) => new SqliteFlowStore(database).forScope(scope),
    log: () => {},
  })
  server = createServer((req, res) => void router.handle(req, res))
  await new Promise<void>((resolve) => server?.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  return (path: string, init: { method?: string; body?: unknown; token?: string } = {}) =>
    fetch(`http://127.0.0.1:${port}${path}`, {
      method: init.method ?? 'GET',
      headers: {
        'content-type': 'application/json',
        ...(init.token === undefined ? {} : { 'x-github-token': init.token }),
      },
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
    })
}

const input = (over: Partial<FlowInput> = {}): FlowInput => ({
  name: 'Backend',
  paused: false,
  repos: ['acme/api'],
  source: { kind: 'issue_status' },
  template: 'basic',
  provider: 'anthropic-api',
  board: { cards: [], agents: [], manual: [] },
  ...over,
})

describe('/api/app', () => {
  it('tells the App client id without any login, so the web can sign in against this runner', async () => {
    const call = await start()
    const res = await call('/api/app/info')
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ client_id: 'Iv-test' })
  })

  it('trades the callback code for a user token without the runner token', async () => {
    const call = await start()
    const res = await call('/api/app/auth/token', {
      method: 'POST',
      body: { code: 'good', redirect_uri: 'https://example.com/auth/callback' },
    })
    expect(await res.json()).toEqual({ access_token: 'user-token', login: 'ana' })
    const bad = await call('/api/app/auth/token', {
      method: 'POST',
      body: { code: 'nope', redirect_uri: 'https://example.com/auth/callback' },
    })
    expect(bad.status).toBe(401)
  })

  it('asks for the GitHub login before listing installations', async () => {
    const call = await start()
    expect((await call('/api/app/installations')).status).toBe(401)
    const res = await call('/api/app/installations', { token: 'user-token' })
    expect(((await res.json()) as { installations: unknown[] }).installations).toHaveLength(2)
  })

  it('keeps the flows of each installation apart, with its own catalog', async () => {
    const call = await start()
    const created = await call('/api/app/installations/1/flows', {
      method: 'POST',
      token: 'user-token',
      body: input(),
    })
    expect(created.status).toBe(200)
    const one = (await (
      await call('/api/app/installations/1/flows', { token: 'user-token' })
    ).json()) as { flows: unknown[]; catalog: { repos: string[] } }
    expect(one.flows).toHaveLength(1)
    expect(one.catalog.repos).toEqual(['acme/api', 'acme/web'])
    const two = (await (
      await call('/api/app/installations/2/flows', { token: 'user-token' })
    ).json()) as { flows: unknown[] }
    expect(two.flows).toEqual([])
  })

  it('lets only an admin of the installation save, and validates against its repos', async () => {
    const call = await start()
    const notAdmin = await call('/api/app/installations/2/flows', {
      method: 'POST',
      token: 'user-token',
      body: input({ repos: ['other/x'] }),
    })
    expect(notAdmin.status).toBe(403)
    const foreign = await call('/api/app/installations/1/flows', {
      method: 'POST',
      token: 'user-token',
      body: input({ repos: ['other/x'] }),
    })
    expect(foreign.status).toBe(422)
    const unknown = await call('/api/app/installations/9/flows', { token: 'user-token' })
    expect(unknown.status).toBe(404)
  })
})
