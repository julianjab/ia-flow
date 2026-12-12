import { afterEach, describe, expect, it } from 'bun:test'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { DispatchOutcome, DomainEvent } from '@ia-flow/agent-engine'
import { createWebhookServer } from '../../http/server.js'
import type { HookSources } from './HookSources.js'
import { mountHooks } from './mountHooks.js'
import { signHook } from './signature.js'

const SECRET = 'whsec_acme'
const BODY = JSON.stringify({ lead_id: 'L-1', pais: 'CO' })
let server: Server | undefined

afterEach(async () => {
  server?.closeAllConnections()
  await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()))
  server = undefined
})

const sources = {
  get: (name: string) => (name === 'acme' ? { name, created_at: '', rotated_at: '' } : undefined),
  secretOf: (name: string) => (name === 'acme' ? SECRET : undefined),
} as HookSources

/** Un runner con el engine falso `dispatch`: devuelve lo que vio la muestra y el log. */
async function start(dispatch: (event: DomainEvent<any>) => Promise<DispatchOutcome>) {
  const sampled: string[] = []
  const lines: string[] = []
  let settled = Promise.resolve()
  const hooks = mountHooks({
    installation: 7,
    engine: {
      dispatch: (event) => {
        const outcome = dispatch(event)
        settled = outcome.then(
          () => new Promise((resolve) => setTimeout(resolve, 0)),
          () => new Promise((resolve) => setTimeout(resolve, 0)),
        )
        return outcome
      },
    },
    sources: () => sources,
    sample: (event) => sampled.push(event.dedupeKey as string),
    log: (line) => lines.push(line),
  })
  server = createWebhookServer({
    secret: undefined,
    onDelivery: async () => {},
    hooks,
    log: () => {},
  })
  await new Promise<void>((resolve) => server?.listen(0, resolve))
  const { port } = server.address() as AddressInfo
  const post = async (delivery: string) => {
    const timestamp = String(Math.floor(Date.now() / 1000))
    const res = await fetch(`http://127.0.0.1:${port}/hooks/7/acme`, {
      method: 'POST',
      body: BODY,
      headers: {
        'content-type': 'application/json',
        'x-ia-flow-timestamp': timestamp,
        'x-ia-flow-signature': signHook(SECRET, timestamp, BODY),
        'x-ia-flow-event': 'lead_created',
        'x-ia-flow-delivery': delivery,
      },
    })
    await settled
    return res.status
  }
  return { sampled, lines, post }
}

describe('mountHooks', () => {
  it('samples a new delivery, but not a resend the engine calls duplicate', async () => {
    const seen = new Set<string>()
    const { post, sampled, lines } = await start(async (event) => {
      const key = event.dedupeKey as string
      if (seen.has(key)) return 'duplicate'
      seen.add(key)
      return 'skipped'
    })
    expect(await post('d-1')).toBe(202)
    expect(await post('d-1')).toBe(202)
    expect(await post('d-2')).toBe(202)
    expect(sampled).toEqual(['hook:acme:d-1', 'hook:acme:d-2'])
    expect(lines.filter((line) => line.startsWith('hook acme.'))).toEqual([
      'hook acme.lead_created: skipped',
      'hook acme.lead_created: duplicate',
      'hook acme.lead_created: skipped',
    ])
  })

  it('still samples when the dispatch fails', async () => {
    const { post, sampled, lines } = await start(async () => {
      throw new Error('boom')
    })
    expect(await post('d-1')).toBe(202)
    expect(sampled).toEqual(['hook:acme:d-1'])
    expect(lines.some((line) => line.includes('el despacho falló'))).toBe(true)
  })
})
