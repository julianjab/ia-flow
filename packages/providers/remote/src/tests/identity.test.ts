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
    if (url.pathname === '/user') return Response.json({ login })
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
    ...(opts.prefix !== undefined ? { identityNamePrefix: opts.prefix } : {}),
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

describe('la API de hosts con identidad de GitHub', () => {
  it('una persona de la org se suscribe con el nombre de su login, sin distinguir mayúsculas', async () => {
    const gh = github()
    const { hub, registry } = identityHub(gh)
    const res = await subscribe(hub, `GitHub ${ALICE}`, 'alice')
    expect(res.status).toBe(200)
    expect(registry.resolve('remote:alice')).toBeDefined()
    expect(hub.list()).toMatchObject([{ name: 'alice', owner: 'github:alice' }])
  })

  it('con prefijo, el nombre es <prefijo><login>; otro nombre se rechaza', async () => {
    const gh = github()
    const { hub } = identityHub(gh, { prefix: 'dev-' })
    expect((await subscribe(hub, `GitHub ${BOB}`, 'bob')).status).toBe(403)
    expect((await subscribe(hub, `GitHub ${BOB}`, 'alice')).status).toBe(403)
    expect((await subscribe(hub, `GitHub ${BOB}`, 'dev-bob')).status).toBe(200)
  })

  it('no puede tomar el nombre de otro host: ni de otra persona ni de uno del token compartido', async () => {
    const gh = github()
    const { hub } = identityHub(gh, { token: TOKEN })
    expect((await subscribe(hub, `Bearer ${TOKEN}`, 'bob')).status).toBe(200)
    // bob (de verdad) no le puede robar el nombre al host del token compartido…
    expect((await subscribe(hub, `GitHub ${BOB}`, 'bob')).status).toBe(409)
    // …ni el token compartido a una persona.
    expect((await subscribe(hub, `GitHub ${ALICE}`, 'alice')).status).toBe(200)
    expect((await subscribe(hub, `Bearer ${TOKEN}`, 'alice')).status).toBe(409)
    expect(hub.list().map((h) => [h.name, h.owner])).toEqual([
      ['bob', 'token'],
      ['alice', 'github:alice'],
    ])
  })

  it('el mismo dueño que vuelve retoma su host (no es un 409)', async () => {
    const gh = github()
    const { hub } = identityHub(gh)
    expect((await subscribe(hub, `GitHub ${ALICE}`, 'alice')).status).toBe(200)
    expect((await subscribe(hub, `GitHub ${ALICE}`, 'alice')).status).toBe(200)
    expect(hub.list()).toHaveLength(1)
  })

  it('carrera: dos suscripciones simultáneas al mismo nombre con dueños distintos, un solo ganador', async () => {
    const gh = github()
    const { hub } = identityHub(gh, { token: TOKEN })
    const results = await Promise.all([
      subscribe(hub, `GitHub ${ALICE}`, 'alice'),
      subscribe(hub, `Bearer ${TOKEN}`, 'alice'),
      subscribe(hub, `GitHub ${ALICE}`, 'alice'),
      subscribe(hub, `Bearer ${TOKEN}`, 'alice'),
    ])
    const owners = new Set(hub.list().map((h) => h.owner))
    expect(owners.size).toBe(1)
    const winner = [...owners][0]
    const statuses = results.map((r) => r.status)
    const wins = winner === 'token' ? [statuses[1], statuses[3]] : [statuses[0], statuses[2]]
    const losses = winner === 'token' ? [statuses[0], statuses[2]] : [statuses[1], statuses[3]]
    expect(wins).toEqual([200, 200])
    expect(losses).toEqual([409, 409])
  })

  it('sin identidad configurada, `GitHub <token>` no entra', async () => {
    const { hub } = makeHub()
    expect((await subscribe(hub, `GitHub ${ALICE}`, 'alice')).status).toBe(401)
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
      { name: 'alice', token: ALICE, authScheme: 'GitHub' },
    )
    hosts.push(host)
    host.start()
    await until(() => registry.resolve('remote:alice') !== undefined)
    const provider = registry.resolve('remote:alice') as Provider
    const submit = tool('submit_done', () => 'ok', { terminal: true })
    const running = provider.run(runContext({ tools: [submit] }))
    await until(() => host.running.length === 1)

    // La sacan de la org; el cache vence y el próximo poll ya no entra.
    gh.orgs.acme = ['bob']
    now = 6 * 60_000
    await until(() => registry.resolve('remote:alice') === undefined, 3_000)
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
    const res = await subscribe(hub, `GitHub ${ALICE}`, 'alice')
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
    const res = await subscribe(hub, `GitHub ${ALICE}`, 'alice')
    const { session } = (await res.json()) as { session: string }
    const poll = await wire(hub)(`${RUNNER}/v1/hosts/${session}/poll`, {
      method: 'POST',
      headers: { authorization: `GitHub ${BOB}`, 'content-type': 'application/json' },
      body: JSON.stringify({ running: [] }),
    })
    expect(poll.status).toBe(403)
  })
})
