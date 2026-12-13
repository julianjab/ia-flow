import { Database } from 'bun:sqlite'
import { afterEach, describe, expect, it } from 'bun:test'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { DevFlowResponse } from '@ia-flow/shared'
import { ApiRouter, HttpError } from '../../http/ApiRouter.js'
import { SqliteDevFlow } from '../../storage/SqliteDevFlow.js'
import { activeRepos } from './DevFlowStore.js'
import { registerDevFlowRoutes } from './devFlowApi.js'

let server: Server | undefined
afterEach(() => {
  server?.close()
  server = undefined
})

const SEEN = ['acme/api', 'acme/web', 'acme/docs']
const WITH_CI = new Set(['acme/api', 'acme/web'])

async function start() {
  const router = new ApiRouter({ token: 'runner-token', log: () => {} })
  const store = new SqliteDevFlow(new Database(':memory:'), () => new Date('2026-12-13T00:00:00Z'))
  const lines: string[] = []
  registerDevFlowRoutes(router, {
    base: '/api/app/installations/:installation',
    installation: 1,
    admitted: async (req) => {
      if (req.params.installation !== '1') throw new HttpError(404, 'otra instalación')
      if (req.header('x-github-token') !== 'admin') throw new HttpError(403, 'sólo un admin')
    },
    store,
    access: {
      repos: async () => SEEN,
      hasCi: async (_installation, repo) => WITH_CI.has(repo),
    },
    log: (line) => lines.push(line),
  })
  server = createServer((req, res) => void router.handle(req, res))
  await new Promise<void>((resolve) => server?.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  const call = (path: string, init: { method?: string; body?: unknown; token?: string } = {}) =>
    fetch(`http://127.0.0.1:${port}/api/app/installations/1/dev-flow${path}`, {
      method: init.method ?? 'GET',
      headers: { 'content-type': 'application/json', 'x-github-token': init.token ?? 'admin' },
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
    })
  return { call, store, lines }
}

describe('dev-flow', () => {
  it('lista los repos que la instalación ve, todos apagados al principio', async () => {
    const { call } = await start()
    const res = await call('')
    expect(res.status).toBe(200)
    expect((await res.json()) as DevFlowResponse).toEqual({
      paused: false,
      repos: [
        { repo: 'acme/api', enabled: false, notes: '' },
        { repo: 'acme/docs', enabled: false, notes: '' },
        { repo: 'acme/web', enabled: false, notes: '' },
      ],
    })
  })

  it('prende un repo con CI, guarda sus notas y lo apaga sin perderlas', async () => {
    const { call, store, lines } = await start()
    const on = await call('/acme/api', {
      method: 'POST',
      body: { enabled: true, notes: 'bun run check' },
    })
    expect(on.status).toBe(200)
    expect(await on.json()).toMatchObject({
      repo: 'acme/api',
      enabled: true,
      notes: 'bun run check',
    })
    expect(activeRepos(store, 1)).toEqual(['acme/api'])

    await call('/acme/api', { method: 'POST', body: { enabled: false } })
    expect(store.list(1)).toEqual([
      {
        repo: 'acme/api',
        enabled: false,
        notes: 'bun run check',
        updated_at: '2026-12-13T00:00:00.000Z',
      },
    ])
    expect(activeRepos(store, 1)).toEqual([])
    expect(lines).toEqual(['dev-flow: acme/api prendido', 'dev-flow: acme/api apagado'])
  })

  it('no prende un repo sin CI ni uno que la App no ve', async () => {
    const { call, store } = await start()
    const noCi = await call('/acme/docs', { method: 'POST', body: { enabled: true } })
    expect(noCi.status).toBe(409)
    expect(await noCi.text()).toContain('agrega un workflow de GitHub Actions primero')
    expect((await call('/otra/cosa', { method: 'POST', body: { enabled: true } })).status).toBe(404)
    expect(store.list(1)).toEqual([])
  })

  it('«pausar todo» deja los repos prendidos pero ninguno activo', async () => {
    const { call, store } = await start()
    await call('/acme/web', { method: 'POST', body: { enabled: true } })
    const paused = await call('/pause', { method: 'POST', body: { paused: true } })
    expect(((await paused.json()) as DevFlowResponse).paused).toBe(true)
    expect(activeRepos(store, 1)).toEqual([])
    expect(store.list(1)[0]?.enabled).toBe(true)

    await call('/pause', { method: 'POST', body: { paused: false } })
    expect(activeRepos(store, 1)).toEqual(['acme/web'])
  })

  it('sólo el admin de esta instalación; un cuerpo inválido es 400', async () => {
    const { call } = await start()
    expect((await call('', { token: 'miembro' })).status).toBe(403)
    expect((await call('/acme/api', { method: 'POST', body: { enabled: 'sí' } })).status).toBe(400)
  })

  it('cada instalación tiene sus filas', async () => {
    const { store } = await start()
    store.set(1, 'acme/api', { enabled: true })
    store.set(2, 'otra/api', { enabled: true })
    store.setPaused(2, true)
    expect(activeRepos(store, 1)).toEqual(['acme/api'])
    expect(activeRepos(store, 2)).toEqual([])
  })
})
