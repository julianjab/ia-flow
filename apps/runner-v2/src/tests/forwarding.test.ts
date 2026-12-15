/**
 * El reenvío de webhooks a un runner propio (B7a): el compartido no despacha los de una
 * instalación registrada y los reenvía firmados; el propio sólo acepta los firmados con su secreto.
 * Al final, un par real en 127.0.0.1 (`mountRunner` + `serve` en puerto 0).
 */
import { Database } from 'bun:sqlite'
import { afterEach, describe, expect, it } from 'bun:test'
import { createHmac, generateKeyPairSync, randomBytes } from 'node:crypto'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { appApi, createAppApi } from '../app/appApi.js'
import { OwnRunnerClient, type PinnedTarget, type RequestPort } from '../app/OwnRunnerClient.js'
import { forwardSignature, OwnRunners } from '../app/OwnRunners.js'
import { type MountedRunner, mountRunner } from '../boot.js'
import { loadRunnerConfig } from '../config/RunnerConfig.js'
import { memoryDriver } from '../engine/mountEngine.js'
import { ApiRouter } from '../http/ApiRouter.js'
import { serve } from '../http/serve.js'
import type { Delivery } from '../intake/dispatch.js'
import { SqliteAppRunners } from '../storage/SqliteAppRunners.js'
import { openAppStore } from '../storage/SqliteAppScopes.js'
import { aesGcmSealer } from '../storage/secretSealer.js'

const WEBHOOK_SECRET = 'gh-s3cret'

const servers: Server[] = []
const cleanups: Array<() => void> = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) cleanup()
  await Promise.all(
    servers.splice(0).map(
      (server) =>
        new Promise<void>((resolve) => {
          server.closeAllConnections()
          server.close(() => resolve())
        }),
    ),
  )
})

const portOf = (server: Server) => (server.address() as AddressInfo).port

/** Espera (con tope, sin timers recurrentes) a que algo pase en segundo plano. */
async function until(done: () => boolean): Promise<void> {
  for (let i = 0; i < 200 && !done(); i++) await new Promise((resolve) => setTimeout(resolve, 10))
}

const issueOf = (installation: number, number = 7) =>
  JSON.stringify({
    action: 'opened',
    installation: { id: installation },
    issue: { number },
    repository: { full_name: 'acme/demo' },
  })

function githubHeaders(body: string, delivery: string) {
  return {
    'content-type': 'application/json',
    'x-github-event': 'issues',
    'x-github-delivery': delivery,
    'x-hub-signature-256': `sha256=${createHmac('sha256', WEBHOOK_SECRET).update(body).digest('hex')}`,
  }
}

/** Un runner de mentira que anota lo que despacha y lo que le llega como delivery. */
function fakeMounted() {
  const dispatched: string[] = []
  const mounted = {
    projects: [],
    pipelines: () => [{ on: ['github.issues'] }],
    engine: {
      dispatch: async (event: { scope?: { deliveryId?: string } }) => {
        dispatched.push(event.scope?.deliveryId ?? '?')
        return 'dispatched'
      },
    },
  } as unknown as MountedRunner
  return { mounted, dispatched }
}

describe('the shared runner forwards the webhooks of a registered installation', () => {
  it('does not dispatch them and posts them signed with the registration secret', async () => {
    const database = new Database(':memory:')
    cleanups.push(() => database.close())
    const store = new SqliteAppRunners(database, aesGcmSealer({ current: randomBytes(32) }))
    store.save(42, 'https://own.example.test/base', 'reg-secret', '2026-12-14T00:00:00.000Z')
    const sent: Array<{ target: PinnedTarget; headers: Record<string, string>; body: string }> = []
    const request: RequestPort = async (target, req) => {
      sent.push({ target, headers: req.headers, body: req.body?.toString('utf-8') ?? '' })
      return { status: 202, body: Buffer.from('{}') }
    }
    const runners = new OwnRunners({
      store,
      client: new OwnRunnerClient({ request, resolve: async () => ['203.0.113.10'] }),
    })
    const { mounted, dispatched } = fakeMounted()
    const delivered: string[] = []
    const server = await serve(mounted, {
      port: 0,
      secret: WEBHOOK_SECRET,
      log: () => undefined,
      forward: (delivery, raw) => runners.forward(delivery, raw),
      onDelivery: (delivery) => delivered.push(delivery.id ?? '?'),
    })
    servers.push(server)
    const url = `http://127.0.0.1:${portOf(server)}/api/webhooks/github`

    const own = issueOf(42)
    expect(
      (await fetch(url, { method: 'POST', body: own, headers: githubHeaders(own, 'd-own') }))
        .status,
    ).toBe(202)
    const other = issueOf(77)
    await fetch(url, { method: 'POST', body: other, headers: githubHeaders(other, 'd-other') })
    await until(() => sent.length > 0 && dispatched.length > 0)

    // La de otra instalación, normal; la registrada, ni al engine ni a la bandeja.
    expect(dispatched).toEqual(['d-other'])
    expect(delivered).toEqual(['d-other'])
    expect(sent).toHaveLength(1)
    const [forwarded] = sent
    expect(forwarded?.target.url.href).toBe('https://own.example.test/base/api/app/forwarded')
    expect(forwarded?.body).toBe(own)
    const ts = Number(forwarded?.headers['x-ia-flow-forward-timestamp'])
    expect(Math.abs(Math.floor(Date.now() / 1000) - ts)).toBeLessThan(60)
    expect(forwarded?.headers).toMatchObject({
      'x-github-event': 'issues',
      'x-github-delivery': 'd-own',
      'x-ia-flow-forward-signature': forwardSignature('reg-secret', own, ts),
    })
    expect(store.get(42)?.lastForwardError).toBeUndefined()
    expect(store.get(42)?.lastForwardAt).toBeString()
  })

  it('notes the failure when the own runner does not answer, after one retry', async () => {
    const database = new Database(':memory:')
    cleanups.push(() => database.close())
    const store = new SqliteAppRunners(database, aesGcmSealer({ current: randomBytes(32) }))
    store.save(42, 'https://own.example.test', 'reg-secret', '2026-12-14T00:00:00.000Z')
    let attempts = 0
    const runners = new OwnRunners({
      store,
      client: new OwnRunnerClient({
        request: async () => {
          attempts++
          throw new Error('ECONNREFUSED')
        },
        resolve: async () => ['203.0.113.10'],
      }),
    })
    const runner = store.get(42)
    if (!runner) throw new Error('sin runner')
    const delivery: Delivery = { event: 'issues', id: 'd-1', payload: JSON.parse(issueOf(42)) }
    expect(await runners.send(runner, delivery, Buffer.from(issueOf(42)))).toBe(false)
    expect(attempts).toBe(2)
    expect(store.get(42)?.lastForwardError).toBe('no respondió')
  })
})

describe('the own runner accepts only deliveries signed with its secret', () => {
  async function ownServer(secret: string) {
    const { mounted, dispatched } = fakeMounted()
    const server = await serve(mounted, {
      port: 0,
      secret: undefined,
      forwardSecret: secret,
      log: () => undefined,
    })
    servers.push(server)
    const post = (body: string, headers: Record<string, string>) =>
      fetch(`http://127.0.0.1:${portOf(server)}/api/app/forwarded`, {
        method: 'POST',
        body,
        headers: { 'content-type': 'application/json', 'x-github-event': 'issues', ...headers },
      })
    return { post, dispatched }
  }

  /** Los headers de un reenvío firmado con `secret` en el segundo `ts` (default: ahora). */
  const signed = (
    secret: string,
    body: string,
    delivery: string,
    ts = Math.floor(Date.now() / 1000),
  ): Record<string, string> => ({
    'x-github-delivery': delivery,
    'x-ia-flow-forward-timestamp': String(ts),
    'x-ia-flow-forward-signature': forwardSignature(secret, body, ts),
  })

  it('a valid signature enters as a delivery', async () => {
    const { post, dispatched } = await ownServer('current')
    const body = issueOf(42)
    const res = await post(body, signed('current', body, 'd-ok'))
    expect(res.status).toBe(202)
    await until(() => dispatched.length > 0)
    expect(dispatched).toEqual(['d-ok'])
  })

  it('a bad, missing or rotated-out signature is 401, and nothing is dispatched', async () => {
    const { post, dispatched } = await ownServer('current')
    const body = issueOf(42)
    const ts = Math.floor(Date.now() / 1000)
    const stamp = { 'x-github-delivery': 'd-bad', 'x-ia-flow-forward-timestamp': String(ts) }
    const signatures: Array<Record<string, string>> = [
      { ...stamp, 'x-ia-flow-forward-signature': forwardSignature('previous', body, ts) },
      { ...stamp, 'x-ia-flow-forward-signature': 'sha256=00' },
      // La de GitHub no vale en esta ruta.
      { ...stamp, 'x-hub-signature-256': forwardSignature('current', body, ts) },
      stamp,
      // Firmado bien pero sin el timestamp en la firma (el esquema viejo, sólo el cuerpo).
      {
        ...stamp,
        'x-ia-flow-forward-signature': `sha256=${createHmac('sha256', 'current').update(body).digest('hex')}`,
      },
    ]
    for (const headers of signatures) expect((await post(body, headers)).status).toBe(401)
    expect(dispatched).toEqual([])
  })

  it('a forward signed outside the ±5 min window is 401 (a captured forward cannot be replayed later)', async () => {
    const { post, dispatched } = await ownServer('current')
    const body = issueOf(42)
    const now = Math.floor(Date.now() / 1000)
    for (const ts of [now - 301, now + 301]) {
      expect((await post(body, signed('current', body, `d-${ts}`, ts))).status).toBe(401)
    }
    // Dentro de la ventana, sí.
    expect((await post(body, signed('current', body, 'd-in', now - 299))).status).toBe(202)
    await until(() => dispatched.length > 0)
    expect(dispatched).toEqual(['d-in'])
  })

  it('the same delivery forwarded twice is ignored the second time', async () => {
    const { post, dispatched } = await ownServer('current')
    const body = issueOf(42)
    const headers = signed('current', body, 'd-twice')
    expect((await post(body, headers)).status).toBe(202)
    const again = await post(body, headers)
    expect(again.status).toBe(200)
    expect(await again.json()).toMatchObject({ duplicate: true, delivery: 'd-twice' })
    await until(() => dispatched.length > 0)
    expect(dispatched).toEqual(['d-twice'])
  })

  it('a forward without x-github-delivery is rejected: the dedupe could not cover it', async () => {
    const { post, dispatched } = await ownServer('current')
    const body = issueOf(42)
    const { 'x-github-delivery': _drop, ...withoutDelivery } = signed('current', body, 'd-x')
    expect((await post(body, withoutDelivery)).status).toBe(400)
    expect(dispatched).toEqual([])
  })

  it('without a forward secret, the route fails closed (503)', async () => {
    const { mounted } = fakeMounted()
    const server = await serve(mounted, { port: 0, secret: WEBHOOK_SECRET, log: () => undefined })
    servers.push(server)
    const res = await fetch(`http://127.0.0.1:${portOf(server)}/api/app/forwarded`, {
      method: 'POST',
      body: '{}',
    })
    expect(res.status).toBe(503)
  })
})

/** Una clave efímera: ningún PEM real. */
const privateKey = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'pem' },
}).privateKey

/** Un runner real con la App (y, si es el propio, la instalación que atiende). */
async function realRunner(ownInstallation?: number) {
  const root = join(tmpdir(), 'ia-flow-runner-test-configs')
  mkdirSync(root, { recursive: true })
  const dir = mkdtempSync(join(root, 'forwarding-'))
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
      ...(ownInstallation ? [`  ownInstallation: ${ownInstallation}`] : []),
      '',
    ].join('\n'),
  )
  const cfg = loadRunnerConfig(dir)
  const app = openAppStore(':memory:', aesGcmSealer({ current: randomBytes(32) }))
  const offline = (async () => Response.json({}, { status: 404 })) as unknown as typeof fetch
  const mounted = await mountRunner(cfg, {
    log: () => undefined,
    testing: {
      githubFetch: offline,
      storeDriver: memoryDriver,
      app: { appId: '123', privateKey },
    },
    app: { definitions: app.definitions, scopes: app.scopes },
  })
  cleanups.push(() => {
    mounted.stop()
    app.close()
  })
  return { cfg, app, mounted }
}

describe('a shared and an own runner on 127.0.0.1', () => {
  it('the shared one registers the own one and forwards it the installation webhooks', async () => {
    // El propio: atiende la 42 y espera el secreto que le dé el compartido.
    const own = await realRunner(42)
    const ownRouter = new ApiRouter({ token: 'own-token', log: () => undefined })
    if (!own.mounted.app) throw new Error('sin App')
    // `app.ownInstallation` de su runner.yaml: lo declara en `GET /api/app/info`.
    expect(own.cfg.app?.ownInstallation).toBe(42)
    appApi(ownRouter, createAppApi({ scopes: own.mounted.app, ownInstallation: 42 }))
    const ownDelivered: Delivery[] = []
    const ownApi = { handle: ownRouter.handle.bind(ownRouter) }
    const shared = await realRunner()
    const runners = new OwnRunners({
      store: shared.app.runners,
      client: new OwnRunnerClient({ allowLoopback: true }),
    })
    const sharedRouter = new ApiRouter({ token: 'shared-token', log: () => undefined })
    if (!shared.mounted.app) throw new Error('sin App')
    appApi(sharedRouter, createAppApi({ scopes: shared.mounted.app, runners }))
    const sharedDelivered: Delivery[] = []
    const sharedServer = await serve(shared.mounted, {
      port: 0,
      secret: WEBHOOK_SECRET,
      log: () => undefined,
      api: { handle: sharedRouter.handle.bind(sharedRouter) },
      forward: (delivery, raw) => runners.forward(delivery, raw),
      onDelivery: (delivery) => sharedDelivered.push(delivery),
      onIgnored: (event) => sharedDelivered.push({ event: event.type, payload: {} }),
    })
    servers.push(sharedServer)

    // El propio arranca sin secreto (todavía no lo tiene): el compartido verifica su `info`.
    const probe = await serve(own.mounted, {
      port: 0,
      secret: undefined,
      log: () => undefined,
      api: ownApi,
    })
    servers.push(probe)
    const ownUrl = `http://127.0.0.1:${portOf(probe)}`
    const shared$ = `http://127.0.0.1:${portOf(sharedServer)}`
    const registered = await fetch(`${shared$}/api/app/installations/42/runner`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json', 'x-ia-flow-token': 'shared-token' },
      body: JSON.stringify({ url: ownUrl }),
    })
    expect(registered.status).toBe(200)
    const ownSecret = ((await registered.json()) as { secret: string }).secret
    expect(ownSecret).toMatch(/^[0-9a-f]{64}$/)

    // El admin configura el secreto en su runner y lo reinicia, en la misma URL.
    const port = portOf(probe)
    await new Promise<void>((resolve) => {
      probe.closeAllConnections()
      probe.close(() => resolve())
    })
    servers.splice(servers.indexOf(probe), 1)
    const ownServer = await serve(own.mounted, {
      port,
      secret: undefined,
      forwardSecret: ownSecret,
      log: () => undefined,
      api: ownApi,
      onDelivery: (delivery) => ownDelivered.push(delivery),
    })
    servers.push(ownServer)

    const body = issueOf(42)
    const res = await fetch(`${shared$}/api/webhooks/github`, {
      method: 'POST',
      body,
      headers: githubHeaders(body, 'd-pair'),
    })
    expect(res.status).toBe(202)
    await until(() => ownDelivered.length > 0)

    // El propio lo recibió como un delivery de GitHub; el compartido no lo vio.
    expect(ownDelivered.map((delivery) => [delivery.event, delivery.id])).toEqual([
      ['issues', 'd-pair'],
    ])
    expect(ownDelivered[0]?.payload).toEqual(JSON.parse(body))
    expect(sharedDelivered).toEqual([])
    expect(shared.app.runners.get(42)?.lastForwardError).toBeUndefined()
  })
})
