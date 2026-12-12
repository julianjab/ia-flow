import { afterEach, describe, expect, it } from 'bun:test'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { DomainEvent } from '@ia-flow/agent-engine'
import { createWebhookServer } from '../../http/server.js'
import { HOOK_MAX_BYTES, hookHandler } from './hookHandler.js'
import { signHook } from './signature.js'
import { TokenBucket } from './TokenBucket.js'

const SECRET = 'whsec_acme'
const NOW_S = 1_800_000_000
let server: Server | undefined

afterEach(async () => {
  server?.closeAllConnections()
  await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()))
  server = undefined
})

async function start(capacity = 30) {
  const delivered: DomainEvent<Record<string, unknown>>[] = []
  const lines: string[] = []
  const hooks = hookHandler({
    installation: 7,
    sources: {
      get: (name) => (name === 'acme' ? { name, created_at: '', rotated_at: '' } : undefined),
      secretOf: (name) => (name === 'acme' ? SECRET : undefined),
    },
    bucket: new TokenBucket({ capacity, perSecond: 0.001 }),
    deliver: (event) => delivered.push(event),
    log: (line) => lines.push(line),
    nowS: () => NOW_S,
  })
  server = createWebhookServer({
    secret: undefined,
    onDelivery: async () => {},
    hooks,
    log: () => {},
  })
  await new Promise<void>((resolve) => server?.listen(0, resolve))
  const { port } = server.address() as AddressInfo
  const post = (path: string, body: string, headers: Record<string, string>) =>
    fetch(`http://127.0.0.1:${port}${path}`, { method: 'POST', body, headers })
  return { delivered, lines, post }
}

function signed(body: string, extra: Record<string, string> = {}, secret = SECRET) {
  const timestamp = String(NOW_S)
  return {
    'content-type': 'application/json',
    'x-ia-flow-timestamp': timestamp,
    'x-ia-flow-signature': signHook(secret, timestamp, body),
    'x-ia-flow-event': 'lead_created',
    ...extra,
  }
}

const BODY = JSON.stringify({ lead_id: 7, pais: 'CO', secreto_del_cliente: 'no-loguear' })

describe('POST /hooks/:installation/:source', () => {
  it('a signed delivery: 202 and the event goes on, without logging the body', async () => {
    const { post, delivered, lines } = await start()
    const res = await post('/hooks/7/acme', BODY, signed(BODY, { 'x-ia-flow-delivery': 'd-1' }))
    expect(res.status).toBe(202)
    expect(delivered.map((event) => [event.type, event.dedupeKey])).toEqual([
      ['acme.lead_created', 'hook:acme:d-1'],
    ])
    expect(lines).toEqual(['hook acme: 202 acme.lead_created'])
    expect(lines.join()).not.toContain('no-loguear')
    expect(lines.join()).not.toContain(SECRET)
  })

  it('401 with no detail for a bad signature, an unknown source or another installation', async () => {
    const { post, delivered } = await start()
    const bad = await post('/hooks/7/acme', BODY, signed(BODY, {}, 'whsec_otro'))
    expect(bad.status).toBe(401)
    expect(await bad.json()).toEqual({})
    expect((await post('/hooks/7/otra', BODY, signed(BODY))).status).toBe(401)
    expect((await post('/hooks/8/acme', BODY, signed(BODY))).status).toBe(401)
    const unsigned = await post('/hooks/7/acme', BODY, { 'content-type': 'application/json' })
    expect(unsigned.status).toBe(401)
    expect(delivered).toEqual([])
  })

  it('413 past 1 MB, and 400 for a body that is not an object or has no event name', async () => {
    const { post } = await start()
    const big = JSON.stringify({ x: 'a'.repeat(HOOK_MAX_BYTES) })
    expect((await post('/hooks/7/acme', big, signed(big))).status).toBe(413)
    const list = '[1,2]'
    expect((await post('/hooks/7/acme', list, signed(list))).status).toBe(400)
    const nameless = '{}'
    const res = await post('/hooks/7/acme', nameless, {
      ...signed(nameless),
      'x-ia-flow-event': '',
    })
    expect(res.status).toBe(400)
  })

  it('429 with Retry-After once the source spends its bucket', async () => {
    const { post, delivered } = await start(1)
    expect((await post('/hooks/7/acme', BODY, signed(BODY))).status).toBe(202)
    const limited = await post('/hooks/7/acme', BODY, signed(BODY))
    expect(limited.status).toBe(429)
    expect(Number(limited.headers.get('retry-after'))).toBeGreaterThan(0)
    expect(delivered).toHaveLength(1)
  })

  it('leaves any other path to the rest of the server', async () => {
    const { post } = await start()
    expect((await post('/hooks/acme', BODY, signed(BODY))).status).toBe(404)
  })
})
