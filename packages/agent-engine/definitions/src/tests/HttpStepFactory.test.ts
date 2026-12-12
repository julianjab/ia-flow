import { createEvent, EventBus } from '@ia-flow/agent-engine'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DefinitionPipelineSource } from '../DefinitionSource.js'
import { MemorySource, pipelineDoc } from './memory.js'

const source = (step: Record<string, unknown>) =>
  new DefinitionPipelineSource(
    new MemorySource({
      id: 's',
      agents: [],
      pipelines: [pipelineDoc({ id: 'p', on: ['e'], do: [step] })],
    }),
  )

describe('http without connection', () => {
  afterEach(() => vi.restoreAllMocks())

  it('the host is written by the definition: a template before it does not load', () => {
    for (const http of ['{{url}}', 'https://{{host}}/x', 'https://api.test{{path}}']) {
      expect(() => source({ http })).toThrow(/sin `connection` el host va escrito/)
    }
  })

  it('an event value cannot change the host: it is encoded, and the origin is checked', async () => {
    const requested: string[] = []
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      requested.push(String(input))
      return new Response('{}', { headers: { 'content-type': 'application/json' } })
    })
    const [pipeline] = source({
      http: 'https://api.test/items/{{path}}',
      headers: { authorization: 'secreto' },
    }).list()
    await pipeline?.execute({
      event: createEvent('e', { path: '@evil.com/x?y#z' }),
      steps: {},
      bus: new EventBus(),
      pipelineId: 'p',
    })
    expect(requested).toEqual(['https://api.test/items/%40evil.com%2Fx%3Fy%23z'])
  })

  it('a fixed URL, without templates, goes as written', async () => {
    const requested: string[] = []
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      requested.push(String(input))
      return new Response('{}', { headers: { 'content-type': 'application/json' } })
    })
    for (const http of ['https://api.test', 'https://api.test/']) {
      const [pipeline] = source({ http }).list()
      await pipeline?.execute({
        event: createEvent('e', {}),
        steps: {},
        bus: new EventBus(),
        pipelineId: 'p',
      })
    }
    expect(requested).toEqual(['https://api.test/', 'https://api.test/'])
  })
})

describe('http with sign', () => {
  afterEach(() => vi.restoreAllMocks())

  const signed = (
    signer: ((name: string) => ((body: string) => Record<string, string>) | undefined) | undefined,
  ) =>
    new DefinitionPipelineSource(
      new MemorySource({
        id: 's',
        agents: [],
        pipelines: [
          pipelineDoc({
            id: 'p',
            on: ['e'],
            do: [
              { http: 'https://api.test/hook', method: 'POST', body: { n: '{{n}}' }, sign: 'acme' },
            ],
          }),
        ],
      }),
      signer ? { signer } : {},
    )

  it('adds the signer headers, computed over the body as it is sent', async () => {
    const sent: { body: unknown; headers: Record<string, string> }[] = []
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) => {
      sent.push({ body: init?.body, headers: init?.headers as Record<string, string> })
      return new Response('{}', { headers: { 'content-type': 'application/json' } })
    })
    const [pipeline] = signed((name) =>
      name === 'acme' ? (body) => ({ 'x-sig': `${name}:${body}` }) : undefined,
    ).list()
    await pipeline?.execute({
      event: createEvent('e', { n: 3 }),
      steps: {},
      bus: new EventBus(),
      pipelineId: 'p',
    })
    expect(sent).toHaveLength(1)
    expect(sent[0]?.body).toBe('{"n":3}')
    expect(sent[0]?.headers['x-sig']).toBe('acme:{"n":3}')
    expect(sent[0]?.headers['content-type']).toBe('application/json')
  })

  it('does not load without a signer of that name', () => {
    expect(() => signed(undefined).list()).toThrow(/no hay con qué firmar "acme"/)
    expect(() => signed(() => undefined).list()).toThrow(/no hay con qué firmar "acme"/)
  })
})
