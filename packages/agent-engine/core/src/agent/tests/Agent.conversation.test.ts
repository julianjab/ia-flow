import { describe, expect, it } from 'vitest'
import { Engine } from '../../engine/Engine.js'
import { InMemoryExecutionStore } from '../../engine/InMemoryExecutionStore.js'
import { StaticPipelineSource } from '../../engine/PipelineSource.js'
import { createEvent, type DomainEvent } from '../../events/DomainEvent.js'
import { EventBus } from '../../events/EventBus.js'
import { Pipeline } from '../../pipeline/Pipeline.js'
import type { PipelineExecutionContext } from '../../pipeline/Runnable.js'
import { Agent } from '../Agent.js'
import {
  type AgentConversationPolicy,
  CONVERSATION_RESUME_HEADING,
  type ConversationLease,
  type ConversationMemory,
  type KeptConversation,
  type StoredAgentConversation,
} from '../ConversationMemory.js'
import { type Provider, ProviderRegistry, type ProviderRunContext } from '../Provider.js'

const POLICY: AgentConversationPolicy = {
  by: 'slack.thread',
  ttlDays: 7,
  maxTokens: 40_000,
  maxToolResultChars: 2_000,
}

const message = (payload: { thread: string; author: string; text?: string }): DomainEvent =>
  createEvent('slack.message', { text: 'hola', ...payload }, { scope: { channel: 'C1' } })

/** Una memoria en un Map: la clave es el hilo, y `admits` deja pasar el mismo hilo y autor. */
class FakeMemory implements ConversationMemory {
  readonly saved = new Map<string, StoredAgentConversation>()
  readonly released: string[] = []

  async open(request: { agentId: string; event: DomainEvent<any> }): Promise<ConversationLease> {
    const { thread, author, text } = request.event.payload as Record<string, string>
    const id = `${request.agentId}|${thread}`
    const stored = this.saved.get(id)
    return {
      id,
      ...(stored ? { stored } : {}),
      message: `de ${author}: ${text}`,
      admits: (event) => {
        const other = event.payload as Record<string, string>
        return other.thread === thread && other.author === author
      },
      save: (provider: string, kept: KeptConversation) => {
        this.saved.set(id, { provider, ...kept })
      },
      release: () => {
        this.released.push(id)
      },
    }
  }
}

/** Un provider que anota lo que recibe y devuelve su conversación: el prompt más lo retomado. */
function recordingProvider(
  options: { id?: string; keeps?: boolean; outcome?: string; throws?: boolean } = {},
) {
  const seen: ProviderRunContext[] = []
  const provider: Provider = {
    id: options.id ?? 'fake',
    run: async (ctx) => {
      seen.push(ctx)
      if (options.throws) throw new Error('se cayó la API')
      const before = (ctx.resume?.conversation as string[] | undefined) ?? []
      return { outcome: options.outcome ?? 'success', conversation: [...before, ctx.prompt] }
    },
    ...(options.keeps === false
      ? {}
      : {
          keepConversation: (conversation: unknown) => ({
            conversation,
            turns: (conversation as string[]).length,
          }),
        }),
  }
  return { provider, seen, registry: new ProviderRegistry().register(provider) }
}

const agentWith = (registry: ProviderRegistry, provider = 'fake') =>
  new Agent({ id: 'helper', provider, prompt: 'Respondé.', conversation: POLICY }, registry)

const ctxFor = (
  event: DomainEvent,
  conversations: ConversationMemory,
): PipelineExecutionContext => ({
  event,
  steps: {},
  bus: new EventBus(),
  pipelineId: 'p',
  conversations,
})

describe('Agent with conversation:', () => {
  it('starts from the prompt the first time and saves what the provider keeps', async () => {
    const memory = new FakeMemory()
    const { registry, seen } = recordingProvider()
    await agentWith(registry).run(ctxFor(message({ thread: 'T1', author: 'U1' }), memory))

    expect(seen[0]?.resume).toBeUndefined()
    expect(seen[0]?.prompt).toBe('Respondé.')
    expect(memory.saved.get('helper|T1')).toEqual({
      provider: 'fake',
      conversation: ['Respondé.'],
      turns: 1,
    })
    expect(memory.released).toEqual(['helper|T1'])
  })

  it('resumes the saved conversation with who writes, what, and the prompt of this turn', async () => {
    const memory = new FakeMemory()
    memory.saved.set('helper|T1', { provider: 'fake', conversation: ['antes'], turns: 1 })
    const { registry, seen } = recordingProvider()
    await agentWith(registry).run(
      ctxFor(message({ thread: 'T1', author: 'U2', text: 'y ahora?' }), memory),
    )

    expect(seen[0]?.resume).toEqual({
      conversation: ['antes'],
      message: 'de U2: y ahora?\n\nRespondé.',
      heading: CONVERSATION_RESUME_HEADING,
    })
    expect(memory.saved.get('helper|T1')?.turns).toBe(2)
  })

  it('does not resume a conversation another provider built', async () => {
    const memory = new FakeMemory()
    memory.saved.set('helper|T1', { provider: 'otro', conversation: ['antes'], turns: 1 })
    const { registry, seen } = recordingProvider()
    await agentWith(registry).run(ctxFor(message({ thread: 'T1', author: 'U1' }), memory))
    expect(seen[0]?.resume).toBeUndefined()
  })

  it('a run that fails keeps the previous conversation, and releases it', async () => {
    const memory = new FakeMemory()
    const previous = { provider: 'fake', conversation: ['antes'], turns: 1 }
    memory.saved.set('helper|T1', previous)
    const { registry } = recordingProvider({ throws: true })
    await expect(
      agentWith(registry).run(ctxFor(message({ thread: 'T1', author: 'U1' }), memory)),
    ).rejects.toThrow('se cayó la API')
    expect(memory.saved.get('helper|T1')).toBe(previous)
    expect(memory.released).toEqual(['helper|T1'])
  })

  it('a provider that reports an error does not save', async () => {
    const memory = new FakeMemory()
    const { registry } = recordingProvider({ outcome: 'error' })
    await expect(
      agentWith(registry).run(ctxFor(message({ thread: 'T1', author: 'U1' }), memory)),
    ).rejects.toThrow()
    expect(memory.saved.size).toBe(0)
  })

  it('a cut run (truncated) does not save', async () => {
    const memory = new FakeMemory()
    const { registry } = recordingProvider({ outcome: 'truncated' })
    await agentWith(registry).run(ctxFor(message({ thread: 'T1', author: 'U1' }), memory))
    expect(memory.saved.size).toBe(0)
  })

  it('a provider that cannot keep conversations runs as always', async () => {
    const memory = new FakeMemory()
    const { registry } = recordingProvider({ keeps: false })
    await agentWith(registry).run(ctxFor(message({ thread: 'T1', author: 'U1' }), memory))
    expect(memory.saved.size).toBe(0)
  })

  it('without the port (no conversations in the engine), nothing changes', async () => {
    const { registry, seen } = recordingProvider()
    await agentWith(registry).run({
      event: message({ thread: 'T1', author: 'U1' }),
      steps: {},
      bus: new EventBus(),
      pipelineId: 'p',
    })
    expect(seen[0]?.resume).toBeUndefined()
  })
})

describe('injects into a conversational agent', () => {
  /** Un agente que queda corriendo hasta `release` y lee su inbox al terminar. */
  function heldAgent() {
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    let started!: () => void
    const running = new Promise<void>((resolve) => {
      started = resolve
    })
    const inbox: string[][] = []
    const registry = new ProviderRegistry().register({
      id: 'fake',
      run: async (ctx) => {
        started()
        await gate
        inbox.push((await ctx.inbox?.()) ?? [])
        return { outcome: 'success', conversation: [ctx.prompt] }
      },
      keepConversation: (conversation) => ({ conversation, turns: 1 }),
    })
    const agent = new Agent(
      {
        id: 'helper',
        provider: 'fake',
        prompt: 'p',
        conversation: POLICY,
        injects: [{ on: ['slack.message'] }],
      },
      registry,
    )
    return { agent, release, running, inbox }
  }

  const engineWith = (agent: Agent, memory: ConversationMemory) =>
    new Engine({
      bus: new EventBus(),
      pipelines: new StaticPipelineSource([
        new Pipeline({ id: 'chat', on: ['slack.message'], do: [agent], ifRunning: 'skip' }),
      ]),
      executions: new InMemoryExecutionStore(),
      conversations: memory,
      formatMessage: (event) => String((event.payload as { text?: string }).text),
    })

  it('a message of the same thread (and person) is injected', async () => {
    const held = heldAgent()
    const engine = engineWith(held.agent, new FakeMemory())
    const first = engine.dispatch(message({ thread: 'T1', author: 'U1' }))
    await held.running
    const outcome = await engine.dispatch(message({ thread: 'T1', author: 'U1', text: 'otra' }))
    held.release()
    await first
    expect(outcome).toBe('injected')
    expect(held.inbox[0]).toEqual(['otra'])
  })

  it('a message of another thread is not injected', async () => {
    const held = heldAgent()
    const engine = engineWith(held.agent, new FakeMemory())
    const first = engine.dispatch(message({ thread: 'T1', author: 'U1' }))
    await held.running
    const outcome = await engine.dispatch(message({ thread: 'T2', author: 'U1', text: 'otra' }))
    held.release()
    await first
    expect(outcome).not.toBe('injected')
    expect(held.inbox[0]).toEqual([])
  })

  it('another person, where the lease does not admit them (a private channel), is not injected', async () => {
    const held = heldAgent()
    const engine = engineWith(held.agent, new FakeMemory())
    const first = engine.dispatch(message({ thread: 'T1', author: 'U1' }))
    await held.running
    const outcome = await engine.dispatch(message({ thread: 'T1', author: 'U2', text: 'yo' }))
    held.release()
    await first
    expect(outcome).not.toBe('injected')
    expect(held.inbox[0]).toEqual([])
  })
})
