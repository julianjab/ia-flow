import type { Provider } from '@ia-flow/agent-engine'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { HostClient } from '../HostClient.js'
import { GithubHostIdentity, type IdentityCheck } from '../HostIdentity.js'
import {
  makeHost,
  makeHub,
  output,
  RUNNER,
  runContext,
  TOKEN,
  tool,
  until,
  wire,
} from './fixtures.js'

// ── Un GitHub falso: tokens → login, y quién es miembro de qué ───────────────

interface FakeGithub {
  users: Record<string, string>
  orgs: Record<string, string[]>
  teams?: Record<string, string[]>
  /** `X-OAuth-Scopes` por token; default `read:org, read:user`. `null`: sin el header. */
  scopes?: Record<string, string>
  down?: boolean
  calls: string[]
}

/** Los miembros de lo que pregunta `path` (una org o un equipo), y quién pregunta por quién. */
function membersOf(gh: FakeGithub, path: string, login: string): string[] | undefined {
  const org = path.match(/^\/user\/memberships\/orgs\/([^/]+)$/)?.[1]
  if (org) return (gh.orgs[org] ?? []).includes(login.toLowerCase()) ? [login] : []
  const team = path.match(/^\/orgs\/([^/]+)\/teams\/([^/]+)\/memberships\/([^/]+)$/)
  if (!team) return undefined
  const members = gh.teams?.[`${team[1]}/${team[2]}`] ?? []
  return members.includes(team[3] as string) ? [login] : []
}

function fakeGithub(state: Omit<FakeGithub, 'calls'>): FakeGithub & { fetch: typeof fetch } {
  const gh: FakeGithub = { ...state, calls: [] }
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input))
    gh.calls.push(url.pathname)
    if (gh.down) throw new TypeError('fetch failed')
    const token = String(new Headers(init?.headers).get('authorization')).replace(/^Bearer /, '')
    const login = gh.users[token]
    if (!login) return Response.json({ message: 'Bad credentials' }, { status: 401 })
    if (url.pathname === '/user') {
      return Response.json(
        { login },
        { headers: { 'x-oauth-scopes': gh.scopes?.[token] ?? 'read:org, read:user' } },
      )
    }
    const members = membersOf(gh, url.pathname, login)
    return members?.length ? Response.json({ state: 'active' }) : Response.json({}, { status: 404 })
  }) as typeof fetch
  return Object.assign(gh, { fetch: fetchImpl })
}

const ALICE = 'gho_alice_secret_token'
const BOB = 'gho_bob_secret_token'
const MALLORY = 'gho_mallory_secret_token'

function github(extra: Partial<Omit<FakeGithub, 'calls'>> = {}) {
  return fakeGithub({
    users: { [ALICE]: 'Alice', [BOB]: 'bob', [MALLORY]: 'mallory' },
    orgs: { acme: ['alice', 'bob'] },
    ...extra,
  })
}

function identityHub(
  gh: ReturnType<typeof github>,
  opts: { now?: () => number; deny?: string[]; prefix?: string; token?: string } = {},
) {
  const identity = new GithubHostIdentity({
    orgs: ['acme'],
    ...(opts.deny ? { deny: opts.deny } : {}),
    fetchImpl: gh.fetch,
    ...(opts.now ? { now: opts.now } : {}),
  })
  return makeHub({
    identity,
    identityNamePrefix: opts.prefix ?? 'dev-',
    ...(opts.now ? { now: opts.now } : {}),
    token: opts.token,
  })
}

function subscribe(hub: ReturnType<typeof makeHub>['hub'], auth: string, name: string) {
  return wire(hub)(`${RUNNER}/v1/hosts/subscribe`, {
    method: 'POST',
    headers: { authorization: auth, 'content-type': 'application/json' },
    body: JSON.stringify({ name }),
  })
}

const hosts: HostClient[] = []
afterEach(async () => {
  await Promise.all(hosts.splice(0).map((host) => host.stop()))
  vi.restoreAllMocks()
})

describe('GithubHostIdentity', () => {
  it('verifica login y membresía; el login sale en minúsculas', async () => {
    const gh = github()
    const identity = new GithubHostIdentity({ orgs: ['ACME'], fetchImpl: gh.fetch })
    expect(await identity.verify(ALICE)).toEqual({ ok: true, login: 'alice' })
    expect(await identity.verify(MALLORY)).toMatchObject({ ok: false, status: 403 })
    expect(await identity.verify('gho_no_existe')).toMatchObject({ ok: false, status: 401 })
    expect(await identity.verify('')).toMatchObject({ ok: false, status: 401 })
  })

  it('deny gana aunque sea de la org, sin distinguir mayúsculas', async () => {
    const gh = github()
    const identity = new GithubHostIdentity({
      orgs: ['acme'],
      deny: ['ALICE'],
      fetchImpl: gh.fetch,
    })
    expect(await identity.verify(ALICE)).toMatchObject({ ok: false, status: 403 })
    expect(await identity.verify(BOB)).toEqual({ ok: true, login: 'bob' })
  })

  it('con equipos, hace falta ser del equipo', async () => {
    const gh = github({ teams: { 'acme/devs': ['bob'] } })
    const identity = new GithubHostIdentity({ teams: ['acme/devs'], fetchImpl: gh.fetch })
    expect(await identity.verify(BOB)).toEqual({ ok: true, login: 'bob' })
    expect(await identity.verify(ALICE)).toMatchObject({ ok: false, status: 403 })
  })

  it('sin orgs ni equipos no arranca: entraría cualquier cuenta de GitHub', () => {
    expect(() => new GithubHostIdentity({})).toThrow(/al menos una org/)
  })

  it('cachea un OK hasta el TTL (tope 5 min) y después vuelve a preguntar', async () => {
    let now = 0
    const gh = github()
    const identity = new GithubHostIdentity({
      orgs: ['acme'],
      ttlMs: 60 * 60_000,
      fetchImpl: gh.fetch,
      now: () => now,
    })
    await identity.verify(ALICE)
    const first = gh.calls.length
    now = 4 * 60_000
    await identity.verify(ALICE)
    expect(gh.calls.length).toBe(first)
    now = 5 * 60_000 + 1
    await identity.verify(ALICE)
    expect(gh.calls.length).toBeGreaterThan(first)
  })

  it('falla cerrado: con GitHub caído y el cache vencido, 503 (no reusa el OK viejo)', async () => {
    let now = 0
    const gh = github()
    const identity = new GithubHostIdentity({ orgs: ['acme'], fetchImpl: gh.fetch, now: () => now })
    expect((await identity.verify(ALICE)).ok).toBe(true)
    gh.down = true
    now = 6 * 60_000
    expect(await identity.verify(ALICE)).toMatchObject({ ok: false, status: 503 })
    // Y sigue cerrado mientras no vuelva.
    expect(await identity.verify(ALICE)).toMatchObject({ ok: false, status: 503 })
  })

  it('un 5xx de GitHub también falla cerrado', async () => {
    const identity = new GithubHostIdentity({
      orgs: ['acme'],
      fetchImpl: (async () => new Response('boom', { status: 502 })) as unknown as typeof fetch,
    })
    expect(await identity.verify(ALICE)).toMatchObject({ ok: false, status: 503 })
  })

  it('el token nunca aparece en lo que devuelve', async () => {
    const gh = github()
    const identity = new GithubHostIdentity({ orgs: ['acme'], fetchImpl: gh.fetch })
    const results: IdentityCheck[] = [
      await identity.verify(ALICE),
      await identity.verify(MALLORY),
      await identity.verify('gho_no_existe'),
    ]
    gh.down = true
    results.push(await identity.verify(BOB))
    const text = JSON.stringify(results)
    for (const secret of [ALICE, MALLORY, BOB, 'gho_no_existe']) expect(text).not.toContain(secret)
  })
})

describe('GithubHostIdentity: lo que GitHub contesta raro', () => {
  it('un 403 por límite (retry-after o x-ratelimit-remaining: 0) es 503, no "no es miembro"', async () => {
    for (const headers of [{ 'retry-after': '60' }, { 'x-ratelimit-remaining': '0' }] as Array<
      Record<string, string>
    >) {
      const gh = github()
      const limited = (async (input: string | URL | Request, init?: RequestInit) =>
        new URL(String(input)).pathname.startsWith('/user/memberships')
          ? new Response('{}', { status: 403, headers })
          : gh.fetch(input, init)) as typeof fetch
      const identity = new GithubHostIdentity({ orgs: ['acme'], fetchImpl: limited })
      expect(await identity.verify(ALICE)).toMatchObject({ ok: false, status: 503 })
    }
  })

  it('un 429 en /user también es 503', async () => {
    const identity = new GithubHostIdentity({
      orgs: ['acme'],
      fetchImpl: (async () => new Response('', { status: 429 })) as unknown as typeof fetch,
    })
    expect(await identity.verify(ALICE)).toMatchObject({ ok: false, status: 503 })
  })

  it('un 200 raro (sin JSON, o sin login) es 503: no se puede verificar', async () => {
    for (const body of ['<html>proxy</html>', '{"id": 1}']) {
      const identity = new GithubHostIdentity({
        orgs: ['acme'],
        fetchImpl: (async () =>
          new Response(body, {
            headers: { 'x-oauth-scopes': 'read:org' },
          })) as unknown as typeof fetch,
      })
      expect(await identity.verify(ALICE)).toMatchObject({ ok: false, status: 503 })
    }
  })

  it('rechaza un token con scopes de más (repo) o que no declara sus scopes', async () => {
    const gh = github({ scopes: { [ALICE]: 'read:org, repo, read:user', [BOB]: '' } })
    const identity = new GithubHostIdentity({ orgs: ['acme'], fetchImpl: gh.fetch })
    const alice = await identity.verify(ALICE)
    expect(alice).toMatchObject({ ok: false, status: 403, login: 'alice' })
    expect(JSON.stringify(alice)).toContain('repo')
    // Sin el header: un fine-grained o de una App no dice qué puede.
    const noHeader = (async (input: string | URL | Request, init?: RequestInit) => {
      const res = await gh.fetch(input, init)
      const headers = new Headers(res.headers)
      headers.delete('x-oauth-scopes')
      return new Response(res.body, { status: res.status, headers })
    }) as typeof fetch
    const strict = new GithubHostIdentity({ orgs: ['acme'], fetchImpl: noHeader })
    expect(await strict.verify(MALLORY)).toMatchObject({ ok: false, status: 403 })
  })

  it('cachea un rechazo un rato: el mismo token malo no vuelve a pegarle a GitHub', async () => {
    const gh = github()
    const identity = new GithubHostIdentity({ orgs: ['acme'], fetchImpl: gh.fetch })
    await identity.verify('gho_no_existe')
    const calls = gh.calls.length
    await identity.verify('gho_no_existe')
    expect(gh.calls.length).toBe(calls)
  })
})

describe('la API de hosts con identidad de GitHub', () => {
  it('una persona de la org se suscribe con el nombre de su login, sin distinguir mayúsculas', async () => {
    const gh = github()
    const { hub, registry } = identityHub(gh)
    const res = await subscribe(hub, `GitHub ${ALICE}`, 'dev-alice')
    expect(res.status).toBe(200)
    expect(registry.resolve('remote:dev-alice')).toBeDefined()
    expect(hub.list()).toMatchObject([{ name: 'dev-alice', owner: 'github:alice' }])
  })

  it('con prefijo, el nombre es <prefijo><login>; otro nombre se rechaza', async () => {
    const gh = github()
    const { hub } = identityHub(gh, { prefix: 'dev-' })
    expect((await subscribe(hub, `GitHub ${BOB}`, 'bob')).status).toBe(403)
    expect((await subscribe(hub, `GitHub ${BOB}`, 'dev-alice')).status).toBe(403)
    expect((await subscribe(hub, `GitHub ${BOB}`, 'dev-bob')).status).toBe(200)
  })

  it('los nombres con prefijo son de las personas: el token compartido no puede tomarlos', async () => {
    const gh = github()
    const { hub } = identityHub(gh, { token: TOKEN })
    // Si el token compartido pudiera suscribir `dev-pod`, el login `pod` lo pisaría cuando se cae.
    expect((await subscribe(hub, `Bearer ${TOKEN}`, 'dev-pod')).status).toBe(403)
    expect((await subscribe(hub, `Bearer ${TOKEN}`, 'dev-alice')).status).toBe(403)
    expect((await subscribe(hub, `Bearer ${TOKEN}`, 'e2e')).status).toBe(200)
    expect((await subscribe(hub, `GitHub ${ALICE}`, 'dev-alice')).status).toBe(200)
    expect(hub.list().map((h) => [h.name, h.owner])).toEqual([
      ['e2e', 'token'],
      ['dev-alice', 'github:alice'],
    ])
  })

  it('sin identidad configurada, el token compartido usa cualquier nombre como siempre', async () => {
    const { hub } = makeHub()
    expect((await subscribe(hub, `Bearer ${TOKEN}`, 'dev-pod')).status).toBe(200)
  })

  it('sin prefijo no arranca: un login no puede caer en el espacio de nombres del token compartido', () => {
    const identity = new GithubHostIdentity({ orgs: ['acme'], fetchImpl: github().fetch })
    expect(() => makeHub({ identity })).toThrow(/identityNamePrefix/)
    expect(() => makeHub({ identity, identityNamePrefix: '' })).toThrow(/identityNamePrefix/)
  })

  it('el login `ci` no toma el host `ci` del token compartido, ni aunque ese host se haya caído', async () => {
    const gh = github({ users: { gho_ci: 'ci' }, orgs: { acme: ['ci'] } })
    const { hub } = identityHub(gh, { token: TOKEN })
    expect((await subscribe(hub, `GitHub gho_ci`, 'ci')).status).toBe(403)
    expect(hub.list()).toEqual([])
    expect((await subscribe(hub, `GitHub gho_ci`, 'dev-ci')).status).toBe(200)
  })

  it('un token basura en un poll no saca al host de nadie', async () => {
    const gh = github()
    const { hub } = identityHub(gh)
    const res = await subscribe(hub, `GitHub ${ALICE}`, 'dev-alice')
    const { session } = (await res.json()) as { session: string }
    const poll = await wire(hub)(`${RUNNER}/v1/hosts/${session}/poll`, {
      method: 'POST',
      headers: { authorization: 'GitHub gho_no_existe', 'content-type': 'application/json' },
      body: JSON.stringify({ running: [] }),
    })
    expect(poll.status).toBe(401)
    expect(hub.list()).toHaveLength(1)
  })

  it('telemetría de los pods (token compartido): como siempre, sin tope ni anotación', async () => {
    const got: unknown[] = []
    const { hub } = makeHub({ telemetryPerMinute: 1, onTelemetry: (_s, p) => void got.push(p) })
    const payload = { resourceSpans: [{ resource: { attributes: [] } }] }
    for (let i = 0; i < 5; i++) {
      const res = await wire(hub)(`${RUNNER}/v1/hosts/telemetry/traces`, {
        method: 'POST',
        headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      })
      expect(res.status).toBe(200)
    }
    expect(got).toEqual(Array(5).fill(payload))
  })

  it('telemetría: sólo con host suscrito, anotada con el dueño (pisando la del host) y con tope', async () => {
    const gh = github()
    const got: unknown[] = []
    const identity = new GithubHostIdentity({ orgs: ['acme'], fetchImpl: gh.fetch })
    const { hub } = makeHub({
      identity,
      identityNamePrefix: 'dev-',
      telemetryPerMinute: 2,
      onTelemetry: (_signal, payload) => {
        got.push(payload)
      },
    })
    const send = () =>
      wire(hub)(`${RUNNER}/v1/hosts/telemetry/traces`, {
        method: 'POST',
        headers: { authorization: `GitHub ${ALICE}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          resourceSpans: [
            {
              resource: {
                attributes: [{ key: 'ia.host.owner', value: { stringValue: 'github:bob' } }],
              },
            },
          ],
        }),
      })
    expect((await send()).status).toBe(403)
    await subscribe(hub, `GitHub ${ALICE}`, 'dev-alice')
    expect((await send()).status).toBe(200)
    expect(JSON.stringify(got[0])).toContain('github:alice')
    expect(JSON.stringify(got[0])).not.toContain('github:bob')
    await send()
    expect((await send()).status).toBe(429)
  })

  it('el mismo dueño que vuelve retoma su host (no es un 409)', async () => {
    const gh = github()
    const { hub } = identityHub(gh)
    expect((await subscribe(hub, `GitHub ${ALICE}`, 'dev-alice')).status).toBe(200)
    expect((await subscribe(hub, `GitHub ${ALICE}`, 'dev-alice')).status).toBe(200)
    expect(hub.list()).toHaveLength(1)
  })

  it('carrera: suscripciones simultáneas al mismo nombre con dueños distintos, un solo dueño', async () => {
    const gh = github()
    const { hub } = identityHub(gh, { token: TOKEN })
    const results = await Promise.all([
      subscribe(hub, `GitHub ${ALICE}`, 'dev-alice'),
      subscribe(hub, `Bearer ${TOKEN}`, 'dev-alice'),
      subscribe(hub, `GitHub ${ALICE}`, 'dev-alice'),
      subscribe(hub, `Bearer ${TOKEN}`, 'dev-alice'),
    ])
    expect(hub.list().map((h) => h.owner)).toEqual(['github:alice'])
    expect(results.map((r) => r.status)).toEqual([200, 403, 200, 403])
  })

  it('sin identidad configurada, `GitHub <token>` no entra', async () => {
    const { hub } = makeHub()
    expect((await subscribe(hub, `GitHub ${ALICE}`, 'dev-alice')).status).toBe(401)
  })

  it('el token del host no aparece en respuestas ni en el log', async () => {
    const gh = github()
    const { hub } = identityHub(gh, { prefix: 'dev-' })
    const lines: string[] = []
    for (const level of ['info', 'warn', 'error', 'debug'] as const) {
      vi.spyOn(hub.log, level).mockImplementation((...args: unknown[]) => {
        lines.push(args.map(String).join(' '))
      })
    }
    const bodies: string[] = []
    for (const [auth, name] of [
      [`GitHub ${MALLORY}`, 'dev-mallory'],
      [`GitHub ${ALICE}`, 'alice'],
      [`GitHub ${ALICE}`, 'dev-alice'],
      ['GitHub gho_no_existe', 'dev-x'],
    ] as const) {
      bodies.push(await (await subscribe(hub, auth, name)).text())
    }
    gh.down = true
    bodies.push(await (await subscribe(hub, `GitHub ${BOB}`, 'dev-bob')).text())
    const text = [...bodies, ...lines].join('\n')
    expect(lines.length).toBeGreaterThan(0)
    for (const secret of [ALICE, MALLORY, BOB, 'gho_no_existe']) expect(text).not.toContain(secret)
  })

  it('revocada a mitad de una corrida: pierde el host y la corrida termina lost (para reasignarse)', async () => {
    let now = 0
    const gh = github()
    const { hub, registry } = identityHub(gh, { now: () => now })
    const host = makeHost(
      hub,
      async (_task, _runner, signal) => {
        await new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve()))
        return output()
      },
      { name: 'dev-alice', token: ALICE, authScheme: 'GitHub' },
    )
    hosts.push(host)
    host.start()
    await until(() => registry.resolve('remote:dev-alice') !== undefined)
    const provider = registry.resolve('remote:dev-alice') as Provider
    const submit = tool('submit_done', () => 'ok', { terminal: true })
    const running = provider.run(runContext({ tools: [submit] }))
    await until(() => host.running.length === 1)

    // La sacan de la org; el cache vence y el próximo poll ya no entra.
    gh.orgs.acme = ['bob']
    now = 6 * 60_000
    await until(() => registry.resolve('remote:dev-alice') === undefined, 3_000)
    expect(hub.list()).toEqual([])
    // Como un host que se va por lease: la corrida vuelve como error y el engine la retoma.
    expect(await running).toMatchObject({
      outcome: 'error',
      summary: expect.stringContaining('ya no entra'),
    })
  })

  it('con GitHub caído no la saca (falla cerrado sin matar nada): el lease decide', async () => {
    let now = 0
    const gh = github()
    const { hub } = identityHub(gh, { now: () => now })
    const res = await subscribe(hub, `GitHub ${ALICE}`, 'dev-alice')
    const { session } = (await res.json()) as { session: string }
    gh.down = true
    now = 6 * 60_000
    const poll = await wire(hub)(`${RUNNER}/v1/hosts/${session}/poll`, {
      method: 'POST',
      headers: { authorization: `GitHub ${ALICE}`, 'content-type': 'application/json' },
      body: JSON.stringify({ running: [] }),
    })
    expect(poll.status).toBe(503)
    expect(hub.list()).toHaveLength(1)
  })

  it('una sesión no se puede usar con otra identidad', async () => {
    const gh = github()
    const { hub } = identityHub(gh)
    const res = await subscribe(hub, `GitHub ${ALICE}`, 'dev-alice')
    const { session } = (await res.json()) as { session: string }
    const poll = await wire(hub)(`${RUNNER}/v1/hosts/${session}/poll`, {
      method: 'POST',
      headers: { authorization: `GitHub ${BOB}`, 'content-type': 'application/json' },
      body: JSON.stringify({ running: [] }),
    })
    expect(poll.status).toBe(403)
  })
})
