/**
 * El broker de tokens (B7b): el runner propio no tiene la clave de la App y le pide al compartido
 * el token de SU instalación, firmando con su secreto de registro. Primero la ruta del compartido
 * (`POST /api/app/installations/:i/runner/token`), después un par real en 127.0.0.1: una llamada a
 * GitHub del propio sale con el token que emitió el compartido.
 */
import { Database } from 'bun:sqlite'
import { afterEach, describe, expect, it } from 'bun:test'
import { generateKeyPairSync, randomBytes } from 'node:crypto'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { GithubClient } from '@ia-flow/github-api'
import { AppRunnerTokenSchema } from '@ia-flow/shared'
import { addLogSink } from '@ia-flow/telemetry'
import { type AppScopesApi, appApi, createAppApi } from '../app/appApi.js'
import { OwnRunnerClient } from '../app/OwnRunnerClient.js'
import { forwardSignature, OwnRunners } from '../app/OwnRunners.js'
import { TokenRateLimit } from '../app/TokenRateLimit.js'
import { mountRunner } from '../boot.js'
import { loadRunnerConfig } from '../config/RunnerConfig.js'
import { memoryDriver } from '../engine/mountEngine.js'
import { resolveGithubAuth } from '../github/githubAuth.js'
import { installationClients } from '../github/InstallationClients.js'
import { ApiRouter } from '../http/ApiRouter.js'
import {
  RUNNER_TOKEN_NONCE_HEADER,
  RUNNER_TOKEN_SIGNATURE_HEADER,
  RUNNER_TOKEN_TIMESTAMP_HEADER,
  requestScope,
  runnerTokenPath,
  stampedSignature,
} from '../http/runnerSignature.js'
import { serve } from '../http/serve.js'
import { SqliteAppRunners } from '../storage/SqliteAppRunners.js'
import { openAppStore } from '../storage/SqliteAppScopes.js'
import { aesGcmSealer } from '../storage/secretSealer.js'

/** Una clave efímera: ningún PEM real. */
const privateKey = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'pem' },
}).privateKey

const cleanups: Array<() => void | Promise<void>> = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

/** Todo lo que se loguea en el proceso (los dos runners): el token no puede aparecer. */
function captureLogs(): string[] {
  const lines: string[] = []
  cleanups.push(addLogSink((record) => lines.push(JSON.stringify(record))))
  return lines
}

function closing(server: Server): void {
  cleanups.push(
    () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections()
        server.close(() => resolve())
      }),
  )
}

/**
 * GitHub de mentira: canjea el token de cada instalación (`ghs_minted-<id>-<n>`, vence en 1 h) y
 * anota con qué token llega cada request de la API.
 */
function fakeGithub() {
  const minted: string[] = []
  const requests: Array<{ path: string; token: string }> = []
  const expiresAt = new Date(Date.now() + 3_600_000).toISOString()
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input))
    const mint = /^\/app\/installations\/(\d+)\/access_tokens$/.exec(url.pathname)
    if (mint && init?.method === 'POST') {
      minted.push(mint[1] as string)
      return Response.json({
        token: `ghs_minted-${mint[1]}-${minted.length}`,
        expires_at: expiresAt,
      })
    }
    const header = new Headers(init?.headers).get('authorization') ?? ''
    requests.push({ path: url.pathname, token: header.replace(/^(Bearer|token) /i, '') })
    return Response.json({})
  }) as unknown as typeof fetch
  return { fetchImpl, minted, requests, expiresAt }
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

/** El compartido: la 42 y la 77 registradas (cada una con su secreto); con o sin la App. */
async function sharedRunner(options: { app?: boolean; rate?: TokenRateLimit } = {}) {
  const github = fakeGithub()
  const database = new Database(':memory:')
  cleanups.push(() => database.close())
  const store = new SqliteAppRunners(database, aesGcmSealer({ current: randomBytes(32) }))
  store.save(42, 'https://own.example.test', 'secret-42', '2026-12-14T00:00:00.000Z')
  store.save(77, 'https://other.example.test', 'secret-77', '2026-12-14T00:00:00.000Z')
  const runnerAuth = { getToken: async () => 'runner-token' }
  const clients = installationClients({
    runner: {
      auth: runnerAuth,
      client: new GithubClient({ auth: runnerAuth, fetchImpl: github.fetchImpl }),
      installationId: 1,
    },
    ...(options.app === false ? {} : { app: { appId: '123', privateKey } }),
    fetchImpl: github.fetchImpl,
  })
  const runners = new OwnRunners({
    store,
    client: new OwnRunnerClient({ resolve: async () => ['203.0.113.10'] }),
    tokens: (installationId) => clients.tokenFor(installationId),
    ...(options.rate ? { tokenRateLimit: options.rate } : {}),
  })
  const routerLog: string[] = []
  const router = new ApiRouter({ token: 'shared-token', log: (line) => routerLog.push(line) })
  appApi(router, createAppApi({ scopes: noScopes, runners }))
  const server = createServer((req, res) => {
    void router.handle(req, res).then((handled) => {
      if (!handled) res.writeHead(404).end()
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  closing(server)
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`

  /** Pide el token de `installation` firmando con `secret` (en `ts`, para la ruta de `signedFor`). */
  const ask = (
    installation: number,
    sign: {
      secret?: string
      ts?: number
      signedFor?: number
      signature?: string
      body?: string
      /** El nonce firmado y enviado (default: uno nuevo); `null`, sin nonce. */
      nonce?: string | null
    } = {},
  ) => {
    const ts = sign.ts ?? Math.floor(Date.now() / 1000)
    const body = sign.body ?? '{}'
    const nonce = sign.nonce === null ? undefined : (sign.nonce ?? randomBytes(16).toString('hex'))
    const scope = requestScope('POST', runnerTokenPath(sign.signedFor ?? installation))
    const signature =
      sign.signature ??
      (sign.secret === undefined
        ? undefined
        : stampedSignature(sign.secret, ts, body, scope, nonce))
    return fetch(`${base}${runnerTokenPath(installation)}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        [RUNNER_TOKEN_TIMESTAMP_HEADER]: String(ts),
        ...(nonce ? { [RUNNER_TOKEN_NONCE_HEADER]: nonce } : {}),
        ...(signature ? { [RUNNER_TOKEN_SIGNATURE_HEADER]: signature } : {}),
      },
      body,
    })
  }
  return { ask, store, github, routerLog }
}

describe('POST /api/app/installations/:i/runner/token on the shared runner', () => {
  it('only the registered installation gets its token: 42 signed with its secret is 200, 77 or 99 with the secret of 42 are 401', async () => {
    const { ask, github } = await sharedRunner()
    const ok = await ask(42, { secret: 'secret-42' })
    expect(ok.status).toBe(200)
    const token = AppRunnerTokenSchema.parse(await ok.json())
    expect(token).toEqual({ token: 'ghs_minted-42-1', expires_at: github.expiresAt })

    // La 77 está registrada con otro secreto; la 99, no: los dos, iguales.
    for (const installation of [77, 99]) {
      const refused = await ask(installation, { secret: 'secret-42' })
      expect(refused.status).toBe(401)
      expect(await refused.json()).toEqual({ error: 'firma inválida' })
    }
    expect(github.minted).toEqual(['42'])
  })

  it('the timestamp has to be inside ±5 min: −301 and +301 are 401, −299 is 200', async () => {
    const { ask } = await sharedRunner()
    const now = Math.floor(Date.now() / 1000)
    for (const ts of [now - 301, now + 301]) {
      const res = await ask(42, { secret: 'secret-42', ts })
      expect(res.status).toBe(401)
      expect(await res.json()).toEqual({ error: 'timestamp fuera de la ventana' })
    }
    expect((await ask(42, { secret: 'secret-42', ts: now - 299 })).status).toBe(200)
  })

  it('a bad, missing, rotated-out or other-route signature is 401, and nothing is minted', async () => {
    const { ask, store, github } = await sharedRunner()
    const ts = Math.floor(Date.now() / 1000)
    const cases: Array<Parameters<typeof ask>[1]> = [
      { signature: 'sha256=00' },
      {},
      // Firmado para la ruta de la 77 (con el secreto de la 42) y mandado a la 42.
      { secret: 'secret-42', signedFor: 77 },
      // La firma de un reenvío (sin método ni ruta) no vale acá.
      { ts, signature: forwardSignature('secret-42', '{}', ts) },
      // El cuerpo cambió después de firmar.
      {
        secret: 'secret-42',
        body: '{"x":1}',
        signature: stampedSignature(
          'secret-42',
          ts,
          '{}',
          requestScope('POST', runnerTokenPath(42)),
        ),
      },
    ]
    for (const sign of cases) expect((await ask(42, { ts, ...sign })).status).toBe(401)
    // Registrar de nuevo rota el secreto: el anterior deja de valer.
    store.save(42, 'https://own.example.test', 'secret-42-rotated', '2026-12-14T01:00:00.000Z')
    expect((await ask(42, { secret: 'secret-42' })).status).toBe(401)
    expect((await ask(42, { secret: 'secret-42-rotated' })).status).toBe(200)
    expect(github.minted).toEqual(['42'])
  })

  it('the same request (same ts and nonce) twice: the second is 401 and gets no token', async () => {
    const { ask } = await sharedRunner()
    const captured = {
      secret: 'secret-42',
      ts: Math.floor(Date.now() / 1000),
      nonce: 'ab'.repeat(16),
    }
    const first = await ask(42, captured)
    expect(first.status).toBe(200)
    const { token } = AppRunnerTokenSchema.parse(await first.json())
    const replayed = await ask(42, captured)
    expect(replayed.status).toBe(401)
    const answer = await replayed.text()
    expect(answer).toBe(JSON.stringify({ error: 'pedido repetido' }))
    expect(answer).not.toContain(token)
  })

  it('two requests with different nonces are both 200', async () => {
    const { ask } = await sharedRunner()
    const ts = Math.floor(Date.now() / 1000)
    expect((await ask(42, { secret: 'secret-42', ts, nonce: '01'.repeat(16) })).status).toBe(200)
    expect((await ask(42, { secret: 'secret-42', ts, nonce: '02'.repeat(16) })).status).toBe(200)
  })

  it('without a nonce, or with one that is not what was signed, it is 401', async () => {
    const { ask, github } = await sharedRunner()
    const ts = Math.floor(Date.now() / 1000)
    // Firmado sin nonce y sin header.
    expect((await ask(42, { secret: 'secret-42', ts, nonce: null })).status).toBe(401)
    // Firmado con un nonce y mandado con otro.
    const signed = stampedSignature(
      'secret-42',
      ts,
      '{}',
      requestScope('POST', runnerTokenPath(42)),
      '03'.repeat(16),
    )
    expect((await ask(42, { ts, signature: signed, nonce: '04'.repeat(16) })).status).toBe(401)
    // Un nonce que no es hex de 16 bytes o más.
    expect((await ask(42, { secret: 'secret-42', ts, nonce: 'short' })).status).toBe(401)
    expect(github.minted).toEqual([])
  })

  it('lasts what GitHub says (1 h), and a second request reuses the cached token', async () => {
    const { ask, github } = await sharedRunner()
    const first = AppRunnerTokenSchema.parse(await (await ask(42, { secret: 'secret-42' })).json())
    const second = AppRunnerTokenSchema.parse(await (await ask(42, { secret: 'secret-42' })).json())
    expect(first.expires_at).toBe(github.expiresAt)
    const lasts = new Date(first.expires_at).getTime() - Date.now()
    expect(lasts).toBeGreaterThan(3_500_000)
    expect(second).toEqual(first)
    expect(github.minted).toEqual(['42'])
  })

  it('a shared runner that is not an App answers 503 with a clear message', async () => {
    const { ask } = await sharedRunner({ app: false })
    const res = await ask(42, { secret: 'secret-42' })
    expect(res.status).toBe(503)
    expect(((await res.json()) as { error: string }).error).toContain('no es una GitHub App')
  })

  it('the token never reaches a log', async () => {
    const logs = captureLogs()
    const { ask, routerLog } = await sharedRunner()
    const { token } = AppRunnerTokenSchema.parse(
      await (await ask(42, { secret: 'secret-42' })).json(),
    )
    await ask(42, { secret: 'nope' })
    const all = [...logs, ...routerLog].join('\n')
    expect(all).toContain('token emitido para el runner propio')
    expect(all).not.toContain(token)
    expect(all).not.toContain('secret-42')
  })
})

/** Una config de prueba en el tmp del sistema, con `app:` (y sus líneas de más). */
function configWith(appLines: string[]) {
  const root = join(tmpdir(), 'ia-flow-runner-test-configs')
  mkdirSync(root, { recursive: true })
  const dir = mkdtempSync(join(root, 'token-broker-'))
  writeFileSync(
    join(dir, 'runner.yaml'),
    [
      'providers:',
      '  anthropic-api:',
      '    baseUrl: http://127.0.0.1:1',
      'retrospective:',
      '  enabled: false',
      'app:',
      '  templates: [desarrollo]',
      ...appLines.map((line) => `  ${line}`),
      '',
    ].join('\n'),
  )
  return loadRunnerConfig(dir)
}

describe('the token route is rate limited per installation', () => {
  it('above the quota an authenticated request is 429 and no token is issued', async () => {
    const { ask } = await sharedRunner({ rate: new TokenRateLimit(2, 60_000) })
    expect((await ask(42, { secret: 'secret-42' })).status).toBe(200)
    expect((await ask(42, { secret: 'secret-42' })).status).toBe(200)
    const limited = await ask(42, { secret: 'secret-42' })
    expect(limited.status).toBe(429)
    const body = (await limited.json()) as Record<string, unknown>
    expect(body.code).toBe('rate_limited')
    expect(JSON.stringify(body)).not.toContain('ghs_')
  })

  it('requests without the secret do not use up the quota of the legitimate runner', async () => {
    const { ask } = await sharedRunner({ rate: new TokenRateLimit(2, 60_000) })
    for (let i = 0; i < 5; i++) expect((await ask(42, { secret: 'wrong' })).status).toBe(401)
    expect((await ask(42, { secret: 'secret-42' })).status).toBe(200)
    expect((await ask(42, { secret: 'secret-42' })).status).toBe(200)
  })

  it('each installation has its own quota', async () => {
    const { ask } = await sharedRunner({ rate: new TokenRateLimit(1, 60_000) })
    expect((await ask(42, { secret: 'secret-42' })).status).toBe(200)
    expect((await ask(42, { secret: 'secret-42' })).status).toBe(429)
    expect((await ask(77, { secret: 'secret-77' })).status).toBe(200)
  })
})

describe('a shared and an own runner on 127.0.0.1', () => {
  it('a GitHub call of the own runner goes out with the token the shared one issued for its installation', async () => {
    const logs = captureLogs()
    // El compartido: la App (clave efímera), GitHub de mentira, la 42 registrada.
    const sharedGithub = fakeGithub()
    const sharedApp = openAppStore(':memory:', aesGcmSealer({ current: randomBytes(32) }))
    const shared = await mountRunner(configWith([]), {
      log: () => undefined,
      testing: {
        githubFetch: sharedGithub.fetchImpl,
        storeDriver: memoryDriver,
        app: { appId: '123', privateKey },
      },
      app: { definitions: sharedApp.definitions, scopes: sharedApp.scopes },
    })
    cleanups.push(() => {
      shared.stop()
      sharedApp.close()
    })
    if (!shared.app) throw new Error('sin App')
    const runners = new OwnRunners({
      store: sharedApp.runners,
      client: new OwnRunnerClient({ allowLoopback: true }),
      tokens: (installationId) => shared.installationToken(installationId),
    })
    const sharedRouter = new ApiRouter({ token: 'shared-token', log: () => undefined })
    appApi(sharedRouter, createAppApi({ scopes: shared.app, runners }))
    const serverLog: string[] = []
    const sharedServer = await serve(shared, {
      port: 0,
      secret: 'gh-s3cret',
      log: (line) => serverLog.push(line),
      api: { handle: sharedRouter.handle.bind(sharedRouter) },
    })
    closing(sharedServer)
    const sharedUrl = `http://127.0.0.1:${(sharedServer.address() as AddressInfo).port}`
    sharedApp.runners.save(42, 'http://127.0.0.1:1', 'pair-secret', '2026-12-14T00:00:00.000Z')

    // El propio: sin PEM, con los tres datos del broker — su identidad sale sola (`auto→broker`).
    const ownCfg = configWith(['ownInstallation: 42', `sharedRunnerUrl: ${sharedUrl}`])
    const resolved = await resolveGithubAuth(
      { IA_FLOW_APP_FORWARD_SECRET: 'pair-secret', IA_FLOW_APP_ALLOW_LOOPBACK_RUNNERS: '1' },
      { broker: ownCfg.app ?? {} },
    )
    expect(resolved.mode).toBe('auto→broker')
    expect(resolved.installationId).toBe(42)
    const ownGithub = fakeGithub()
    const ownApp = openAppStore(':memory:')
    const own = await mountRunner(ownCfg, {
      log: () => undefined,
      testing: {
        githubFetch: ownGithub.fetchImpl,
        storeDriver: memoryDriver,
        identity: {
          auth: resolved.auth,
          mode: resolved.mode,
          ...(resolved.installationId !== undefined
            ? { installationId: resolved.installationId }
            : {}),
        },
      },
      app: { definitions: ownApp.definitions, scopes: ownApp.scopes },
    })
    cleanups.push(() => {
      own.stop()
      ownApp.close()
    })

    // Un ámbito de la 42 en el propio habla con GitHub con el token que emitió el compartido.
    await own.services.githubFor?.(42).requestJson('/repos/acme/demo')
    await own.services.githubFor?.(42).requestJson('/repos/acme/demo/issues')
    expect(sharedGithub.minted).toEqual(['42'])
    expect(ownGithub.minted).toEqual([])
    expect(ownGithub.requests).toEqual([
      { path: '/repos/acme/demo', token: 'ghs_minted-42-1' },
      { path: '/repos/acme/demo/issues', token: 'ghs_minted-42-1' },
    ])

    // Ni el log del compartido ni el del propio lo tienen.
    const all = [...logs, ...serverLog].join('\n')
    expect(all).toContain('token de la instalación recibido del compartido')
    expect(all).not.toContain('ghs_minted-42-1')
  })
})
