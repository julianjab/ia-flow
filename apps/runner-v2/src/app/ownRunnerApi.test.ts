import { Database } from 'bun:sqlite'
import { afterEach, describe, expect, it } from 'bun:test'
import { randomBytes } from 'node:crypto'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { AppInstallationsSchema, AppRunnerRegistrationSchema } from '@ia-flow/shared'
import { ApiRouter } from '../http/ApiRouter.js'
import { SqliteAppRunners } from '../storage/SqliteAppRunners.js'
import { aesGcmSealer, type SecretSealer } from '../storage/secretSealer.js'
import { type AppScopesApi, appApi, createAppApi } from './appApi.js'
import { OwnRunnerClient, type PinnedTarget, type RequestPort } from './OwnRunnerClient.js'
import { OwnRunners } from './OwnRunners.js'

const TOKEN = 'runner-secret'
const OWN_URL = 'https://own.example.test'

/**
 * GitHub falso: `admin` administra la 42 (`acme`), `member` la ve sin admin, `outsider` no la ve.
 */
function fakeGithub(): typeof fetch {
  const people: Record<string, { login: string; installations: number[]; role?: string }> = {
    admin: { login: 'someone', installations: [42], role: 'admin' },
    member: { login: 'other', installations: [42], role: 'member' },
    outsider: { login: 'nobody', installations: [9] },
  }
  const accounts: Record<number, { login: string; type: string }> = {
    42: { login: 'acme', type: 'Organization' },
    9: { login: 'beta', type: 'Organization' },
  }
  return (async (input: string, init?: RequestInit) => {
    const url = new URL(input)
    const token = new Headers(init?.headers).get('authorization')?.replace('Bearer ', '') ?? ''
    const person = people[token]
    if (!person) return Response.json({ message: 'Bad credentials' }, { status: 401 })
    if (url.pathname === '/user') return Response.json({ login: person.login })
    if (url.pathname === '/user/installations') {
      return Response.json({
        total_count: person.installations.length,
        installations: person.installations.map((id) => ({ id, account: accounts[id] })),
      })
    }
    if (url.pathname === '/user/memberships/orgs/acme' && person.role) {
      return Response.json({ role: person.role, state: 'active' })
    }
    return Response.json({ message: 'Not Found' }, { status: 404 })
  }) as unknown as typeof fetch
}

const noScopes: AppScopesApi = {
  list: () => [],
  enable: () => {
    throw new Error('no')
  },
  disable: () => false as never,
  projectOf: () => undefined,
  pause: () => undefined,
  isPaused: () => false,
  templateNames: () => ['desarrollo'],
}

/** El otro lado: lo que contesta `GET <url>/api/app/info`, y a dónde se conectó cada llamada. */
function otherSide(reply: (target: PinnedTarget) => { status: number; body: string }) {
  const calls: PinnedTarget[] = []
  const request: RequestPort = async (target) => {
    calls.push(target)
    const { status, body } = reply(target)
    return { status, body: Buffer.from(body) }
  }
  return { calls, request }
}

const declares = (installation?: number) => () => ({
  status: 200,
  body: JSON.stringify({
    client_id: null,
    login_available: false,
    ...(installation ? { serves_installation: installation } : {}),
  }),
})

const closers: Array<() => void> = []
afterEach(() => {
  for (const close of closers.splice(0)) close()
})

async function start(
  reply = declares(42),
  sealer: SecretSealer | null = aesGcmSealer({ current: randomBytes(32) }),
) {
  const database = new Database(':memory:')
  // `null`: un compartido sin IA_FLOW_APP_SECRETS_KEY.
  const store = new SqliteAppRunners(database, sealer ?? undefined)
  const side = otherSide(reply)
  let n = 0
  const runners = new OwnRunners({
    store,
    client: new OwnRunnerClient({ request: side.request, resolve: async () => ['203.0.113.10'] }),
    newSecret: () => `secret-${++n}`,
  })
  const router = new ApiRouter({ token: TOKEN, log: () => undefined })
  appApi(
    router,
    createAppApi({
      scopes: noScopes,
      fetchImpl: fakeGithub(),
      publicUrl: 'https://shared.example.test',
      runners,
    }),
  )
  const server = createServer((req, res) => {
    void router.handle(req, res).then((handled) => {
      if (!handled) res.writeHead(404).end()
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  closers.push(() => {
    server.closeAllConnections()
    server.close()
    database.close()
  })
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/app`
  const call = (
    method: string,
    path: string,
    headers: Record<string, string>,
    body?: unknown,
  ): Promise<Response> =>
    fetch(`${base}${path}`, {
      method,
      headers: { 'content-type': 'application/json', ...headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
  const as = (token: string) => ({ 'x-github-token': token })
  const register = (headers: Record<string, string>, url = OWN_URL) =>
    call('PUT', '/installations/42/runner', headers, { url })
  return { call, as, register, store, side }
}

describe('PUT /api/app/installations/:i/runner', () => {
  it('an admin registers a runner that declares the installation, and gets the secret once', async () => {
    const { register, as, store, side } = await start()
    const res = await register(as('admin'))
    expect(res.status).toBe(200)
    const body = AppRunnerRegistrationSchema.parse(await res.json())
    expect(body).toEqual({ installation_id: 42, url: OWN_URL, secret: 'secret-1', rotated: false })
    expect(side.calls.map((target) => target.url.href)).toEqual([`${OWN_URL}/api/app/info`])
    expect(store.get(42)).toMatchObject({ url: OWN_URL, secret: 'secret-1' })
  })

  it('the operator can register too', async () => {
    const { register } = await start()
    expect((await register({ 'x-ia-flow-token': TOKEN })).status).toBe(200)
  })

  it('a member without admin is 403, someone who does not see it 404, nothing saved', async () => {
    const { register, as, store, side } = await start()
    expect((await register(as('member'))).status).toBe(403)
    expect((await register(as('outsider'))).status).toBe(404)
    expect(store.get(42)).toBeUndefined()
    expect(side.calls).toEqual([])
  })

  it('a runner that does not declare the installation, or does not answer, is 422 without saving', async () => {
    for (const reply of [
      declares(77),
      declares(),
      () => ({ status: 500, body: 'traza interna del otro lado' }),
      () => ({ status: 302, body: '' }),
      () => ({ status: 200, body: 'no es json' }),
    ]) {
      const { register, as, store } = await start(reply)
      const res = await register(as('admin'))
      expect(res.status).toBe(422)
      expect(JSON.stringify(await res.json())).not.toContain('traza interna')
      expect(store.get(42)).toBeUndefined()
    }
  })

  it('a URL the shared runner must not call is 422, before calling it', async () => {
    const { register, as, store, side } = await start()
    for (const url of ['http://own.example.test', 'https://10.0.0.5', 'https://169.254.169.254']) {
      const res = await register(as('admin'), url)
      expect(res.status).toBe(422)
      expect(((await res.json()) as { error: string }).error).toContain('URL no permitida')
    }
    expect(side.calls).toEqual([])
    expect(store.get(42)).toBeUndefined()
  })

  it('without IA_FLOW_APP_SECRETS_KEY it is 503, before calling the URL, and nothing is saved (T220)', async () => {
    const { register, as, store, side } = await start(declares(42), null)
    const res = await register(as('admin'))
    expect(res.status).toBe(503)
    expect(((await res.json()) as { error: string }).error).toContain('IA_FLOW_APP_SECRETS_KEY')
    expect(side.calls).toEqual([])
    expect(store.get(42)).toBeUndefined()
  })

  it('a second PUT rotates the secret', async () => {
    const { register, as, store } = await start()
    await register(as('admin'))
    const second = AppRunnerRegistrationSchema.parse(await (await register(as('admin'))).json())
    expect(second).toMatchObject({ secret: 'secret-2', rotated: true })
    expect(store.get(42)?.secret).toBe('secret-2')
  })

  it('installations shows the own runner for the registered one', async () => {
    const { register, as, call } = await start()
    const before = AppInstallationsSchema.parse(
      await (await call('GET', '/installations', as('admin'))).json(),
    )
    expect(before.installations[0]?.runner).toEqual({
      url: 'https://shared.example.test',
      own: false,
    })
    await register(as('admin'))
    const after = AppInstallationsSchema.parse(
      await (await call('GET', '/installations', as('admin'))).json(),
    )
    expect(after.installations[0]?.runner).toEqual({ url: OWN_URL, own: true })
  })
})

describe('DELETE /api/app/installations/:i/runner', () => {
  it('only an admin removes it, and the installation goes back to the shared runner', async () => {
    const { register, as, call, store } = await start()
    await register(as('admin'))
    expect((await call('DELETE', '/installations/42/runner', as('member'))).status).toBe(403)
    const res = await call('DELETE', '/installations/42/runner', as('admin'))
    expect(await res.json()).toEqual({ installation_id: 42, removed: true })
    expect(store.get(42)).toBeUndefined()
    expect((await call('DELETE', '/installations/42/runner', as('admin'))).status).toBe(404)
  })
})
