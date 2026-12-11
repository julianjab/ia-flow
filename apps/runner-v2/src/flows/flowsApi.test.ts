import { Database } from 'bun:sqlite'
import { afterEach, describe, expect, it } from 'bun:test'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { type FlowInput, FlowSchema, FlowsResponseSchema } from '@ia-flow/shared'
import { ApiRouter } from '../http/ApiRouter.js'
import { SqliteFlowStore } from '../storage/SqliteFlowStore.js'
import { buildFlowCatalog } from './flowCatalog.js'
import { registerFlowRoutes } from './flowsApi.js'

const TOKEN = 'test-token'
let server: Server | undefined

afterEach(() => {
  server?.close()
  server = undefined
})

async function start() {
  const router = new ApiRouter({ token: TOKEN, log: () => {} })
  const lines: string[] = []
  registerFlowRoutes(router, {
    store: new SqliteFlowStore(new Database(':memory:')),
    catalog: async () => buildFlowCatalog({ repos: ['o/api', 'o/web'], projects: [] }),
    log: (line) => lines.push(line),
  })
  server = createServer((req, res) => void router.handle(req, res))
  await new Promise<void>((resolve) => server?.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  const call = (path: string, init: { method?: string; body?: unknown } = {}) =>
    fetch(`http://127.0.0.1:${port}${path}`, {
      method: init.method ?? 'GET',
      headers: { 'x-ia-flow-token': TOKEN, 'content-type': 'application/json' },
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
    })
  return { call, lines }
}

const input = (over: Partial<FlowInput> = {}): FlowInput => ({
  name: 'Backend',
  paused: false,
  repos: ['o/api'],
  source: { kind: 'issue_status' },
  template: 'basic',
  provider: 'anthropic-api',
  board: {
    cards: [
      {
        agent: 'implementer',
        place: { column: 'in_progress' },
        runs: [
          {
            order: 0,
            triggers: ['arrive'],
            conditions: { pipeline: [], step: [] },
            grouped: false,
            judge: {},
            filters: { column: 'item.status' },
            advanced: {},
          },
        ],
      },
    ],
    agents: [
      {
        id: 'implementer',
        prompt: 'Implementá el plan.',
        runsWhere: 'default',
        where: {},
        uses: [],
        exits: [{ name: 'done', effects: [{ kind: 'move', column: 'in_review' }] }],
        advanced: {},
      },
    ],
    manual: [],
  },
  ...over,
})

describe('/api/flows', () => {
  it('lists the flows with the catalog the web builds them from', async () => {
    const { call } = await start()
    const body = FlowsResponseSchema.parse(await (await call('/api/flows')).json())
    expect(body.flows).toEqual([])
    expect(body.catalog.repos).toEqual(['o/api', 'o/web'])
    expect(body.catalog.templates.map((t) => t.id)).toEqual(['basic', 'design', 'review'])
    expect(body.catalog.signals).toEqual([])
    expect(body.catalog.actions.find((a) => a.id === 'pr_checks')?.writes).toBe(false)
  })

  it('creates, saves and deletes a flow', async () => {
    const { call, lines } = await start()
    const created = FlowSchema.parse(
      await (await call('/api/flows', { method: 'POST', body: input() })).json(),
    )
    const saved = await call(`/api/flows/${created.id}`, {
      method: 'POST',
      body: input({ name: 'API', paused: true }),
    })
    expect(FlowSchema.parse(await saved.json())).toMatchObject({ id: created.id, name: 'API' })
    expect((await call(`/api/flows/${created.id}`, { method: 'DELETE' })).status).toBe(200)
    expect(FlowsResponseSchema.parse(await (await call('/api/flows')).json()).flows).toEqual([])
    expect(lines).toEqual(['flujo «Backend» creado', 'flujo «API» guardado'])
  })

  it('answers 422 with what is wrong when a repo is already in another flow', async () => {
    const { call } = await start()
    await call('/api/flows', { method: 'POST', body: input() })
    const res = await call('/api/flows', { method: 'POST', body: input({ name: 'Otro' }) })
    expect(res.status).toBe(422)
    expect(JSON.stringify(await res.json())).toContain('o/api ya está en el flujo «Backend»')
  })

  it('lets a flow keep its own repos when it is saved again', async () => {
    const { call } = await start()
    const created = FlowSchema.parse(
      await (await call('/api/flows', { method: 'POST', body: input() })).json(),
    )
    const res = await call(`/api/flows/${created.id}`, { method: 'POST', body: input() })
    expect(res.status).toBe(200)
  })

  it('answers 422 when the runner would not load what the flow compiles to', async () => {
    const { call } = await start()
    const flow = input()
    const [agent] = flow.board.agents
    const open = { ...flow.board, agents: [{ ...agent, exits: [{ name: 'done', effects: [] }] }] }
    const res = await call('/api/flows', { method: 'POST', body: { ...flow, board: open } })
    expect(res.status).toBe(422)
    expect(JSON.stringify(await res.json())).toContain('la salida \\"done\\" no tiene destino')
  })

  it('answers 400 to a body that does not fit the schema and 404 to an unknown flow', async () => {
    const { call } = await start()
    expect((await call('/api/flows', { method: 'POST', body: { name: '' } })).status).toBe(400)
    expect((await call('/api/flows/nope', { method: 'POST', body: input() })).status).toBe(404)
    expect((await call('/api/flows/nope', { method: 'DELETE' })).status).toBe(404)
  })
})
