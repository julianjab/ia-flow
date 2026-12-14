import { afterEach, describe, expect, it } from 'bun:test'
import { createHmac } from 'node:crypto'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { MountedRunner } from '../boot.js'
import { serve } from '../http/serve.js'
import { deliveryScope } from '../intake/dispatch.js'

const repository = { full_name: 'acme/subscriptions' }

describe('deliveryScope', () => {
  it('tags a delivery with its id, repo and issue or PR, for the trace', () => {
    expect(
      deliveryScope({
        event: 'issue_comment',
        id: 'd-1',
        payload: { issue: { number: 7 }, repository },
      }),
    ).toEqual({
      source: 'webhook',
      deliveryId: 'd-1',
      repo: 'acme/subscriptions',
      issue: 'acme/subscriptions#7',
    })
    expect(
      deliveryScope({
        event: 'pull_request',
        payload: { pull_request: { number: 12 }, repository },
      }),
    ).toMatchObject({ issue: 'acme/subscriptions#12' })
  })

  it('leaves out what the payload does not bring', () => {
    expect(deliveryScope({ event: 'projects_v2_item', payload: {} })).toEqual({
      source: 'webhook',
    })
  })
})

describe('serve — despacho fallido', () => {
  let server: Server | undefined
  afterEach(async () => {
    server?.closeAllConnections()
    await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()))
    server = undefined
  })

  it('logs the cause of every pipeline that failed, not just the aggregate message', async () => {
    const lines: string[] = []
    const mounted = {
      projects: [],
      pipelines: () => [{ on: ['github.check_suite'] }],
      engine: {
        dispatch: async () => {
          throw new AggregateError([new Error('sin token de GitHub')], '1 pipeline(s) failed')
        },
      },
    } as unknown as MountedRunner
    server = await serve(mounted, { port: 0, secret: 's3cret', log: (line) => lines.push(line) })
    const { port } = server.address() as AddressInfo
    const body = JSON.stringify({ action: 'completed' })
    const res = await fetch(`http://127.0.0.1:${port}/api/webhooks/github`, {
      method: 'POST',
      body,
      headers: {
        'x-github-event': 'check_suite',
        'x-github-delivery': 'd-9',
        'x-hub-signature-256': `sha256=${createHmac('sha256', 's3cret').update(body).digest('hex')}`,
        'content-type': 'application/json',
      },
    })
    expect(res.status).toBe(202)
    for (let i = 0; i < 100 && !lines.some((l) => l.includes('el despacho falló')); i++) {
      await new Promise((resolve) => setTimeout(resolve, 10))
    }
    expect(lines.join('\n')).toContain(
      'check_suite.completed (d-9): el despacho falló: 1 pipeline(s) failed [errors[0]: Error: sin token de GitHub]',
    )
  })
})

describe('serve — ecos de la marca Working', () => {
  let server: Server | undefined
  afterEach(async () => {
    server?.closeAllConnections()
    await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()))
    server = undefined
  })

  async function deliver(sender: string) {
    const dispatched: string[] = []
    const delivered: string[] = []
    const ignored: string[] = []
    const mounted = {
      projects: [{ id: 'p1', workingMarker: { field: 'Working', on: 'Yes' } }],
      ownSenders: /\[bot\]$/,
      pipelines: () => [{ on: ['github.projects_v2_item'] }],
      engine: {
        dispatch: async (event: { type: string }) => {
          dispatched.push(event.type)
          return 'skipped'
        },
      },
    } as unknown as MountedRunner
    server = await serve(mounted, {
      port: 0,
      secret: 's3cret',
      log: () => {},
      onDelivery: (delivery) => delivered.push(delivery.event),
      onIgnored: (_event, reason) => ignored.push(reason),
    })
    const { port } = server.address() as AddressInfo
    const body = JSON.stringify({
      action: 'edited',
      projects_v2_item: { node_id: 'ITEM', content_type: 'Issue' },
      changes: { field_value: { field_name: 'Working', field_type: 'single_select' } },
      sender: { login: sender },
    })
    const res = await fetch(`http://127.0.0.1:${port}/api/webhooks/github`, {
      method: 'POST',
      body,
      headers: {
        'x-github-event': 'projects_v2_item',
        'x-github-delivery': 'd-10',
        'x-hub-signature-256': `sha256=${createHmac('sha256', 's3cret').update(body).digest('hex')}`,
        'content-type': 'application/json',
      },
    })
    expect(res.status).toBe(202)
    await new Promise((resolve) => setTimeout(resolve, 20))
    return { dispatched, delivered, ignored }
  }

  it('drops the runner’s own Working edit before the inbox or the intake see it', async () => {
    const { dispatched, delivered, ignored } = await deliver('ai-lh-developer[bot]')
    expect(dispatched).toEqual([])
    expect(delivered).toEqual([])
    expect(ignored).toEqual(['eco de la marca Working (ai-lh-developer[bot])'])
  })

  it('a person’s Working edit still goes through', async () => {
    const { dispatched, delivered } = await deliver('julianjab')
    expect(dispatched).toEqual(['github.projects_v2_item'])
    expect(delivered).toEqual(['projects_v2_item'])
  })
})

describe('serve — interfaz', () => {
  let server: Server | undefined
  afterEach(async () => {
    server?.closeAllConnections()
    await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()))
    server = undefined
  })

  it('con host escucha sólo en esa interfaz', async () => {
    const mounted = { projects: [], pipelines: () => [] } as unknown as MountedRunner
    const lines: string[] = []
    server = await serve(mounted, {
      port: 0,
      host: '127.0.0.1',
      secret: 's3cret',
      log: (line) => lines.push(line),
    })
    expect((server.address() as AddressInfo).address).toBe('127.0.0.1')
    expect(
      lines.some((line) => line.startsWith('→ escuchando webhooks en http://127.0.0.1:')),
    ).toBe(true)
  })
})
