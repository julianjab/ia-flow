import { afterEach, describe, expect, it } from 'bun:test'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import {
  AppInfoSchema,
  AppInstallationsSchema,
  AppReposSchema,
  AppScopeListSchema,
  AppTokenSchema,
} from '@ia-flow/shared'
import { ApiRouter } from '../http/ApiRouter.js'
import type { AppScope } from './AppScope.js'
import { type AppScopesApi, appApi, createAppApi } from './appApi.js'
import type { AppLoginConfig } from './GithubUserApi.js'

const TOKEN = 'runner-secret'
const LOGIN: AppLoginConfig = { clientId: 'Iv1.app', clientSecret: 'shh', slug: 'ia-flow' }

/**
 * GitHub falso. Tokens: `admin` (dueño de la cuenta `someone` y admin de `acme`), `member`
 * (miembro de `acme`, sin admin) y `outsider` (sin membresía en `acme`); cualquier otro, 401.
 * Instalaciones: 42 de `acme` (org) y 7 de `someone` (user), visibles para `admin` y `member`;
 * `outsider` sólo ve la 9 de `beta`.
 */
function fakeGithub() {
  const calls: string[] = []
  const people: Record<string, { login: string; installations: number[]; role?: string }> = {
    admin: { login: 'someone', installations: [42, 7], role: 'admin' },
    member: { login: 'other', installations: [42, 7], role: 'member' },
    outsider: { login: 'nobody', installations: [9] },
  }
  const accounts: Record<number, { login: string; type: string }> = {
    42: { login: 'acme', type: 'Organization' },
    7: { login: 'someone', type: 'User' },
    9: { login: 'beta', type: 'Organization' },
  }
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
  type Person = (typeof people)[string]
  const routes = (person: Person): Record<string, () => Response> => ({
    '/user': () => json({ login: person.login }),
    '/user/installations': () =>
      json({
        total_count: person.installations.length,
        installations: person.installations.map((id) => ({
          id,
          account: accounts[id],
          app_slug: 'ia-flow',
        })),
      }),
    '/user/memberships/orgs/acme': () =>
      person.role
        ? json({ role: person.role, state: 'active' })
        : json({ message: 'Not Found' }, 404),
  })
  const repositories = (path: string) =>
    /^\/user\/installations\/\d+\/repositories$/.test(path)
      ? () =>
          json({
            total_count: 3,
            repositories: [
              { id: 1001, full_name: 'acme/demo' },
              { id: 1002, full_name: 'acme/a' },
              { id: 1003, full_name: 'acme/suelto' },
            ],
          })
      : undefined
  const fetchImpl = (async (input: string, init?: RequestInit) => {
    const url = new URL(input)
    calls.push(url.pathname)
    if (url.href === 'https://github.com/login/oauth/access_token') {
      const { code } = JSON.parse(String(init?.body)) as { code: string }
      return code === 'good'
        ? json({ access_token: 'admin', token_type: 'bearer', refresh_token: 'ghr_x' })
        : json({ error: 'bad_verification_code' })
    }
    const token = new Headers(init?.headers).get('authorization')?.replace('Bearer ', '') ?? ''
    const person = people[token]
    if (!person) return json({ message: 'Bad credentials' }, 401)
    const route = routes(person)[url.pathname] ?? repositories(url.pathname)
    return route ? route() : json({ message: 'Not Found' }, 404)
  }) as unknown as typeof fetch
  return { calls, fetchImpl }
}

const scope = (kind: 'repo' | 'project', id: string, repos: string[]): AppScope => ({
  installationId: 42,
  kind,
  id,
  template: 'desarrollo',
  board:
    kind === 'repo'
      ? { owner: 'acme', repo: 'demo' }
      : { ownerKind: 'orgs', owner: 'acme', number: 3 },
  repos,
  vars: {},
  createdAt: '2026-12-14T00:00:00.000Z',
})

/** Los ámbitos de la 42: el repo `acme/demo` suelto y el Project 3 con `acme/A`. */
function fakeScopes() {
  const scopes = [scope('repo', '1001', ['acme/demo']), scope('project', '3', ['acme/A'])]
  const paused = new Set<number>()
  const api: AppScopesApi = {
    list: (installationId) => scopes.filter((s) => s.installationId === installationId),
    enable: () => scopes[0] as AppScope,
    disable: () => true as never,
    projectOf: () => undefined,
    pause: (installationId, value) => {
      if (value) paused.add(installationId)
      else paused.delete(installationId)
    },
    isPaused: (installationId) => paused.has(installationId),
    templateNames: () => ['desarrollo'],
  }
  return { api, paused }
}

const closers: Array<() => void> = []
afterEach(() => {
  for (const close of closers.splice(0)) close()
})

async function start(options: { login?: AppLoginConfig; publicUrl?: string } = {}) {
  const github = fakeGithub()
  const scopes = fakeScopes()
  const router = new ApiRouter({ token: TOKEN, log: () => undefined })
  appApi(
    router,
    createAppApi({
      scopes: scopes.api,
      fetchImpl: github.fetchImpl,
      ...(options.login ? { login: options.login } : {}),
      ...(options.publicUrl ? { publicUrl: options.publicUrl } : {}),
    }),
  )
  const server = createServer((req, res) => {
    void router.handle(req, res).then((handled) => {
      if (!handled) res.writeHead(404).end()
    })
  })
  await new Promise<void>((resolve) => server.listen(0, resolve))
  closers.push(() => {
    server.closeAllConnections()
    server.close()
  })
  const base = `http://localhost:${(server.address() as AddressInfo).port}/api/app`
  const call = (path: string, init: { body?: unknown; headers?: Record<string, string> } = {}) =>
    fetch(`${base}${path}`, {
      method: init.body === undefined ? 'GET' : 'POST',
      headers: { 'content-type': 'application/json', ...init.headers },
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
    })
  const as = (token: string) => ({ 'x-github-token': token })
  return { call, as, github, scopes }
}

describe('App API: info and login', () => {
  it('info says whether there is login, without auth', async () => {
    const off = await start()
    expect(AppInfoSchema.parse(await (await off.call('/info')).json())).toEqual({
      client_id: null,
      login_available: false,
    })
    const on = await start({ login: LOGIN })
    expect(await (await on.call('/info')).json()).toEqual({
      client_id: 'Iv1.app',
      slug: 'ia-flow',
      login_available: true,
    })
  })

  it('exchanges a code for a token, without the refresh token', async () => {
    const { call } = await start({ login: LOGIN })
    const res = await call('/auth/token', { body: { code: 'good' } })
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(AppTokenSchema.parse(body)).toEqual({ access_token: 'admin', token_type: 'bearer' })
    expect(body).not.toHaveProperty('refresh_token')
  })

  it('a rejected code is 401, an invalid body 400, and no login 503', async () => {
    const { call } = await start({ login: LOGIN })
    expect((await call('/auth/token', { body: { code: 'vencido' } })).status).toBe(401)
    expect((await call('/auth/token', { body: {} })).status).toBe(400)
    const off = await start()
    expect((await off.call('/auth/token', { body: { code: 'good' } })).status).toBe(503)
  })
})

describe('App API: installations', () => {
  it('lists the installations with can_admin and the runner', async () => {
    const { call, as } = await start({ publicUrl: 'https://runner.example.test' })
    const admin = AppInstallationsSchema.parse(
      await (await call('/installations', { headers: as('admin') })).json(),
    )
    const runner = { url: 'https://runner.example.test', own: false }
    expect(admin.installations).toEqual([
      { id: 42, account: { login: 'acme', type: 'Organization' }, can_admin: true, runner },
      { id: 7, account: { login: 'someone', type: 'User' }, can_admin: true, runner },
    ])
    // Miembro de la org sin admin, y otra persona en la cuenta de usuario de `someone`.
    const member = AppInstallationsSchema.parse(
      await (await call('/installations', { headers: as('member') })).json(),
    )
    expect(member.installations.map((i) => [i.id, i.can_admin])).toEqual([
      [42, false],
      [7, false],
    ])
  })

  it('without membership, an org installation is not admin; runner url null without publicUrl', async () => {
    const { call, as } = await start()
    const outsider = AppInstallationsSchema.parse(
      await (await call('/installations', { headers: as('outsider') })).json(),
    )
    expect(outsider.installations).toEqual([
      {
        id: 9,
        account: { login: 'beta', type: 'Organization' },
        can_admin: false,
        runner: { url: null, own: false },
      },
    ])
  })

  it('401 without a token or with an invalid one', async () => {
    const { call, as } = await start()
    expect((await call('/installations')).status).toBe(401)
    expect((await call('/installations', { headers: as('revocado') })).status).toBe(401)
  })

  it('caches per token: two requests, one round of GitHub calls', async () => {
    const { call, as, github } = await start()
    await call('/installations', { headers: as('admin') })
    await call('/installations/42/scopes', { headers: as('admin') })
    expect(github.calls.filter((path) => path === '/user').length).toBe(1)
    expect(github.calls.filter((path) => path === '/user/installations').length).toBe(1)
    expect(github.calls.filter((path) => path.startsWith('/user/memberships')).length).toBe(1)
  })
})

describe('App API: authorize on the installation routes', () => {
  const flowOff = { body: { enabled: false } }

  it('a person who does not see the installation gets 404 everywhere', async () => {
    const { call, as } = await start()
    const headers = as('outsider')
    expect((await call('/installations/42/scopes', { headers })).status).toBe(404)
    expect((await call('/installations/42/repos', { headers })).status).toBe(404)
    expect(
      (await call('/installations/42/scopes/repo/1001/flow', { ...flowOff, headers })).status,
    ).toBe(404)
    expect(
      (await call('/installations/42/pause', { body: { paused: true }, headers })).status,
    ).toBe(404)
  })

  it('a member reads but cannot write (403)', async () => {
    const { call, as, scopes } = await start()
    const headers = as('member')
    const list = await call('/installations/42/scopes', { headers })
    expect(list.status).toBe(200)
    expect(AppScopeListSchema.parse(await list.json()).scopes.length).toBe(2)
    expect(
      (await call('/installations/42/scopes/repo/1001/flow', { ...flowOff, headers })).status,
    ).toBe(403)
    expect(
      (await call('/installations/42/pause', { body: { paused: true }, headers })).status,
    ).toBe(403)
    expect(scopes.paused.has(42)).toBe(false)
  })

  it('an admin writes', async () => {
    const { call, as, scopes } = await start()
    const headers = as('admin')
    expect(
      (await call('/installations/42/pause', { body: { paused: true }, headers })).status,
    ).toBe(200)
    expect(scopes.paused.has(42)).toBe(true)
  })

  it('an admin only turns on a board of the account of the installation, with repos it sees (T225)', async () => {
    const { call, as } = await start()
    const headers = as('admin')
    const on = (board: Record<string, unknown>, repos?: string[]) => ({
      body: { enabled: true, board, ...(repos ? { repos } : {}) },
      headers,
    })
    const project = { owner_kind: 'orgs', owner: 'acme', number: 3 }
    expect(
      (await call('/installations/42/scopes/repo/1001/flow', on({ owner: 'ACME', repo: 'demo' })))
        .status,
    ).toBe(200)
    expect(
      (await call('/installations/42/scopes/project/3/flow', on(project, ['acme/a', 'acme/demo'])))
        .status,
    ).toBe(200)
    // El repo de otra cuenta: su credencial dejaría de ser la de su dueño.
    const foreign = await call('/installations/42/scopes/repo/1001/flow', {
      ...on({ owner: 'julianjab', repo: 'ia-flow' }),
    })
    expect(foreign.status).toBe(422)
    expect(await foreign.text()).toContain('no de la cuenta de la instalación')
    // Un Project de otra cuenta, aunque liste repos de ésta.
    expect(
      (
        await call(
          '/installations/42/scopes/project/3/flow',
          on({ ...project, owner: 'beta' }, ['acme/a']),
        )
      ).status,
    ).toBe(422)
    // Un Project de la cuenta que lista un repo ajeno, o uno de la cuenta que la instalación no ve.
    const listed = await call(
      '/installations/42/scopes/project/3/flow',
      on(project, ['acme/a', 'beta/x', 'acme/hidden']),
    )
    expect(listed.status).toBe(422)
    expect(await listed.text()).toContain('beta/x, acme/hidden')
  })

  it('401 without any token, or with an invalid runner token', async () => {
    const { call } = await start()
    expect((await call('/installations/42/scopes')).status).toBe(401)
    const headers = { 'x-ia-flow-token': 'otro' }
    expect(
      (await call('/installations/42/pause', { body: { paused: true }, headers })).status,
    ).toBe(401)
  })

  it('the runner operator can do everything, without asking GitHub', async () => {
    const { call, github, scopes } = await start()
    const headers = { 'x-ia-flow-token': TOKEN }
    expect((await call('/installations/42/scopes', { headers })).status).toBe(200)
    expect(
      (await call('/installations/42/pause', { body: { paused: true }, headers })).status,
    ).toBe(200)
    expect(scopes.paused.has(42)).toBe(true)
    // Prende lo que pida (es el dueño del runner), sin validar contra GitHub.
    const body = { enabled: true, board: { owner: 'otra', repo: 'cosa' } }
    expect((await call('/installations/42/scopes/repo/1/flow', { body, headers })).status).toBe(200)
    expect(github.calls).toEqual([])
  })
})

describe('App API: repos', () => {
  it('lists the repos with flow: own scope or in a Project with flow', async () => {
    const { call, as } = await start()
    const res = await call('/installations/42/repos', { headers: as('member') })
    expect(AppReposSchema.parse(await res.json()).repos).toEqual([
      { id: 1001, full_name: 'acme/demo', flow: true },
      { id: 1002, full_name: 'acme/a', flow: true },
      { id: 1003, full_name: 'acme/suelto', flow: false },
    ])
  })

  it('the operator still needs a person token to list repos', async () => {
    const { call } = await start()
    const res = await call('/installations/42/repos', { headers: { 'x-ia-flow-token': TOKEN } })
    expect(res.status).toBe(401)
  })
})
