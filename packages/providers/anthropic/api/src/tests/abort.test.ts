/**
 * Una corrida cortada desde afuera (`ProviderRunContext.signal`) corta el pedido en curso —el
 * `fetch` y un stream a medias—, no lo reintenta y devuelve lo mismo que entre vueltas.
 */
import type { EventBus, PipelineExecutionContext, ProviderRunContext } from '@ia-flow/agent-engine'
import { createEvent } from '@ia-flow/agent-engine'
import { describe, expect, it } from 'vitest'
import { AnthropicClient } from '../AnthropicClient.js'
import { AnthropicProvider } from '../AnthropicProvider.js'

function ctxFor(overrides: Partial<ProviderRunContext> = {}): ProviderRunContext {
  const execCtx = {
    event: createEvent('a', {}),
    steps: {},
    bus: {} as EventBus,
    pipelineId: 'p',
  } satisfies PipelineExecutionContext
  return {
    agentId: 'x',
    prompt: 'hola',
    systemPrompts: [],
    variables: {},
    providerConfig: {},
    mcpServers: [],
    tools: [],
    ctx: execCtx,
    ...overrides,
  }
}

/** Un `fetch` que nunca contesta solo: sólo termina si lo abortan, como el de verdad. */
function hangingFetch() {
  const calls: Array<AbortSignal | undefined> = []
  const fetchImpl = (_url: string, init: RequestInit) => {
    calls.push(init.signal ?? undefined)
    return new Promise<Response>((_, reject) => {
      init.signal?.addEventListener('abort', () =>
        reject(new DOMException('The operation was aborted.', 'AbortError')),
      )
    })
  }
  return { calls, fetchImpl: fetchImpl as unknown as typeof fetch }
}

/** Un `fetch` que contesta 200 con un stream SSE que empieza y nunca termina, salvo abortado. */
function halfStreamFetch() {
  const encoder = new TextEncoder()
  const fetchImpl = (_url: string, init: RequestInit) => {
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(
          encoder.encode(
            'event: message_start\ndata: {"type":"message_start","message":{"id":"m","content":[],"usage":{}}}\n\n',
          ),
        )
        init.signal?.addEventListener('abort', () =>
          controller.error(new DOMException('The operation was aborted.', 'AbortError')),
        )
      },
    })
    return Promise.resolve(
      new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } }),
    )
  }
  return fetchImpl as unknown as typeof fetch
}

const provider = (fetchImpl: typeof fetch, stream = false) =>
  new AnthropicProvider({
    id: 'anthropic-api',
    model: 'claude-x',
    apiKey: 'sk',
    stream,
    maxRetries: 3,
    fetchImpl,
  })

describe('cutting a run from outside', () => {
  it('a request that never answers is cut at once, with the signal reaching the fetch', async () => {
    const { calls, fetchImpl } = hangingFetch()
    const controller = new AbortController()
    setTimeout(() => controller.abort('venció el plazo'), 30)
    const started = Date.now()
    const result = await provider(fetchImpl).run(ctxFor({ signal: controller.signal }))
    expect(Date.now() - started).toBeLessThan(1_000)
    expect(calls).toEqual([controller.signal])
    expect(result).toEqual({
      outcome: 'error',
      summary: 'la corrida se cortó desde afuera: venció el plazo',
    })
  })

  it('a stream cut halfway stops reading and is not retried', async () => {
    let requests = 0
    const fetchImpl = ((url: string, init: RequestInit) => {
      requests++
      return halfStreamFetch()(url, init)
    }) as unknown as typeof fetch
    const controller = new AbortController()
    setTimeout(() => controller.abort('venció el plazo'), 30)
    const result = await provider(fetchImpl, true).run(ctxFor({ signal: controller.signal }))
    expect(requests).toBe(1)
    expect(result).toMatchObject({ outcome: 'error' })
  })

  it('the client does not retry an aborted request, nor waits out its backoff', async () => {
    let requests = 0
    const fetchImpl = (async () => {
      requests++
      return new Response('{}', { status: 529 })
    }) as unknown as typeof fetch
    const client = new AnthropicClient({ apiKey: 'sk', fetchImpl, maxRetries: 5 })
    const controller = new AbortController()
    setTimeout(() => controller.abort('basta'), 20)
    const started = Date.now()
    await expect(
      client.send({ model: 'm', messages: [] }, { stream: false, signal: controller.signal }),
    ).rejects.toThrow()
    expect(Date.now() - started).toBeLessThan(1_000)
    expect(requests).toBe(1)
  })

  it('without a signal nothing changes: the request goes as always', async () => {
    const seen: Array<AbortSignal | null | undefined> = []
    const fetchImpl = (async (_url: string, init: RequestInit) => {
      seen.push(init.signal)
      return new Response(
        JSON.stringify({ content: [{ type: 'text', text: 'listo' }], stop_reason: 'end_turn' }),
        { headers: { 'content-type': 'application/json' } },
      )
    }) as unknown as typeof fetch
    expect(await provider(fetchImpl).run(ctxFor())).toEqual({
      outcome: 'success',
      summary: 'listo',
    })
    expect(seen).toEqual([undefined])
  })
})
