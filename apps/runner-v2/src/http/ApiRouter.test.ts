import { afterEach, describe, expect, it } from 'bun:test'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { ApiRouter, HttpError } from './ApiRouter.js'

let server: Server | undefined
afterEach(() => {
  server?.close()
  server = undefined
})

async function start(lines: string[]) {
  const router = new ApiRouter({
    token: 't',
    log: (line) => lines.push(line),
    logRejected: (path) => path.startsWith('/api/app/'),
  })
  router.post(
    '/api/app/installations/:installation/canvas',
    async () => {
      throw new HttpError(422, 'la acción «x» no existe')
    },
    { public: true },
  )
  router.get('/api/app/ok', async () => ({ ok: true }), { public: true })
  router.get(
    '/api/otro',
    async () => {
      throw new HttpError(404, 'no está')
    },
    { public: true },
  )
  server = createServer((req, res) => {
    void router.handle(req, res)
  })
  await new Promise<void>((resolve) => server?.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  return (method: string, path: string) => fetch(`http://127.0.0.1:${port}${path}`, { method })
}

describe('ApiRouter.logRejected', () => {
  it('los 4xx de las rutas elegidas van al log con método, ruta, status y motivo', async () => {
    const lines: string[] = []
    const call = await start(lines)
    expect((await call('POST', '/api/app/installations/7/canvas')).status).toBe(422)
    expect((await call('GET', '/api/app/ok')).status).toBe(200)
    expect((await call('GET', '/api/otro')).status).toBe(404)
    expect(lines).toEqual([
      'api POST /api/app/installations/7/canvas → 422: la acción «x» no existe',
    ])
  })
})
