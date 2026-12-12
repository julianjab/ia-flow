import { Database } from 'bun:sqlite'
import { afterEach, describe, expect, it } from 'bun:test'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { CanvasPipelineInput } from '@ia-flow/shared'
import { ApiRouter, HttpError } from '../../http/ApiRouter.js'
import { SqliteCanvasStore } from '../../storage/SqliteCanvasStore.js'
import { resolvedPipeline } from './canvasDocs.js'
import { registerCompositeRoutes } from './compositesApi.js'

let server: Server | undefined
afterEach(() => {
  server?.close()
  server = undefined
})

const AVISAR = {
  id: 'avisar-y-anotar',
  name: 'Avisar y anotar',
  description: 'deja una nota',
  params: [{ name: 'texto', label: 'Texto', type: 'text', default: 'hola' }],
  steps: [{ kind: 'log', text: '{{params.texto}}' }],
}

const USING_IT: CanvasPipelineInput = {
  name: 'Avisar',
  on: 'acme.lead_created',
  steps: [{ kind: 'composite', id: 'avisar-y-anotar', with: {} }],
}

/** Las rutas sobre un store en memoria; `problems` resuelve la pipeline como el runner. Sólo el
 *  token `admin` entra. */
async function start() {
  const router = new ApiRouter({ token: 'runner-token', log: () => {} })
  const store = new SqliteCanvasStore(new Database(':memory:'))
  registerCompositeRoutes(router, {
    base: '/api/app/installations/:installation',
    admitted: async (req) => {
      if (req.header('x-github-token') !== 'admin') throw new HttpError(403, 'Sólo un admin')
    },
    store,
    problems: (pipeline, composites) => {
      try {
        resolvedPipeline(pipeline, composites)
        return []
      } catch (err) {
        return [(err as Error).message]
      }
    },
  })
  server = createServer((req, res) => void router.handle(req, res))
  await new Promise<void>((resolve) => server?.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  const call = (path: string, init: { method?: string; body?: unknown; token?: string } = {}) =>
    fetch(`http://127.0.0.1:${port}/api/app/installations/1/canvas/actions${path}`, {
      method: init.method ?? 'GET',
      headers: { 'content-type': 'application/json', 'x-github-token': init.token ?? 'admin' },
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
    })
  return { call, store }
}

const errorOf = async (res: Response) => ((await res.json()) as { error: string }).error

describe('compositesApi', () => {
  it('crea una, 409 si ya existe, y dice en qué pipelines se usa', async () => {
    const { call, store } = await start()
    expect((await call('', { method: 'POST', body: AVISAR })).status).toBe(200)
    expect((await call('', { method: 'POST', body: AVISAR })).status).toBe(409)
    store.create(USING_IT)
    const { actions } = (await (await call('')).json()) as {
      actions: { id: string; used_by: { name: string }[] }[]
    }
    expect(actions.map((a) => [a.id, a.used_by.map((p) => p.name)])).toEqual([
      ['avisar-y-anotar', ['Avisar']],
    ])
  })

  it('un body inválido es un 400; sin admin, lo que diga admitted', async () => {
    const { call } = await start()
    expect((await call('', { method: 'POST', body: { ...AVISAR, steps: [] } })).status).toBe(400)
    expect((await call('', { token: 'otro' })).status).toBe(403)
  })

  it('422 si usa un parámetro que no declara, o si el cambio rompe una pipeline que la usa', async () => {
    const { call, store } = await start()
    const undeclared = await call('', { method: 'POST', body: { ...AVISAR, params: [] } })
    expect(undeclared.status).toBe(422)
    expect(await errorOf(undeclared)).toBe('usa {{params.texto}}, que no declara')

    await call('', { method: 'POST', body: AVISAR })
    store.create(USING_IT)
    const required = await call('/avisar-y-anotar', {
      method: 'POST',
      body: { ...AVISAR, params: [{ name: 'texto', label: 'Texto', type: 'text' }] },
    })
    expect(required.status).toBe(422)
    expect(await errorOf(required)).toBe(
      '«Avisar»: «Avisar y anotar» necesita un valor para «Texto»',
    )

    const edited = await call('/avisar-y-anotar', {
      method: 'POST',
      body: { ...AVISAR, name: 'Avisar y anotar (v2)' },
    })
    expect(edited.status).toBe(200)
    expect(store.composites()[0]?.name).toBe('Avisar y anotar (v2)')
  })

  it('editar: 404 si no existe, 400 si cambia el id', async () => {
    const { call } = await start()
    expect((await call('/nada', { method: 'POST', body: AVISAR })).status).toBe(404)
    await call('', { method: 'POST', body: AVISAR })
    const renamed = await call('/avisar-y-anotar', {
      method: 'POST',
      body: { ...AVISAR, id: 'otra' },
    })
    expect(renamed.status).toBe(400)
  })

  it('409 al borrar una que se usa; sin usos, se borra; dos veces, 404', async () => {
    const { call, store } = await start()
    await call('', { method: 'POST', body: AVISAR })
    const pipeline = store.create(USING_IT)
    const used = await call('/avisar-y-anotar', { method: 'DELETE' })
    expect(used.status).toBe(409)
    expect(await errorOf(used)).toContain('Se usa en 1: «Avisar»')

    store.remove(pipeline.id)
    expect((await call('/avisar-y-anotar', { method: 'DELETE' })).status).toBe(200)
    expect((await call('/avisar-y-anotar', { method: 'DELETE' })).status).toBe(404)
  })
})
