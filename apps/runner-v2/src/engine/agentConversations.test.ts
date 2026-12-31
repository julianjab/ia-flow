import { Database } from 'bun:sqlite'
import { describe, expect, it } from 'bun:test'
import {
  Agent,
  type AgentConversationPolicy,
  CONVERSATION_DEFAULTS,
  createEvent,
  type DomainEvent,
  EventBus,
  ProviderRegistry,
  type ProviderRunContext,
} from '@ia-flow/agent-engine'
import { SqliteAgentConversations } from '../storage/SqliteAgentConversations.js'
import { AgentConversations, conversationId } from './agentConversations.js'

const DAY_MS = 86_400_000
const POLICY: AgentConversationPolicy = { by: 'slack.thread', ...CONVERSATION_DEFAULTS }

/** Un `slack.message` como lo arma el ingreso (`slackMessageEvent`). */
const slack = (over: {
  author: string
  isPrivate: boolean
  thread?: string
  text?: string
  channel?: string
}): DomainEvent =>
  createEvent('slack.message', {
    text: over.text ?? 'hola',
    channel: over.channel ?? 'C1',
    author: over.author,
    ts: '20.0',
    threadTs: over.thread ?? '10.0',
    isPrivate: over.isPrivate,
    threadKey: `${over.channel ?? 'C1'}:${over.thread ?? '10.0'}`,
  })

/** El runner con su base en memoria, un reloj a mano y un agente que recuerda lo que vio. */
function harness(options: { waitMs?: number } = {}) {
  let now = Date.parse('2026-12-01T10:00:00Z')
  const store = new SqliteAgentConversations(new Database(':memory:'))
  const memory = new AgentConversations(store, {
    now: () => now,
    ...(options.waitMs !== undefined ? { waitMs: options.waitMs } : {}),
  })
  const seen: ProviderRunContext[] = []
  let fail = false
  const registry = new ProviderRegistry().register({
    id: 'fake',
    run: async (ctx) => {
      seen.push(ctx)
      if (fail) throw new Error('la API no contestó')
      const before = (ctx.resume?.conversation as string[] | undefined) ?? []
      return {
        outcome: 'success',
        conversation: [...before, ctx.resume ? ctx.resume.message : ctx.prompt],
      }
    },
    keepConversation: (conversation) => ({
      conversation,
      turns: (conversation as string[]).length,
    }),
  })
  const agent = new Agent(
    { id: 'helper', provider: 'fake', prompt: 'Respondé.', conversation: POLICY },
    registry,
  )
  const run = (event: DomainEvent) =>
    agent.run({ event, steps: {}, bus: new EventBus(), pipelineId: 'chat', conversations: memory })
  return {
    store,
    memory,
    seen,
    run,
    time: () => now,
    advance: (ms: number) => {
      now += ms
    },
    failing: () => {
      fail = true
    },
  }
}

describe('AgentConversations — who resumes', () => {
  it('in a public channel, anyone writing in the thread resumes it, and the author goes in the turn', async () => {
    const h = harness()
    await h.run(slack({ author: 'U1', isPrivate: false }))
    await h.run(slack({ author: 'U2', isPrivate: false, text: '¿y el otro?' }))

    expect(h.seen[0]?.resume).toBeUndefined()
    expect(h.seen[1]?.resume?.conversation).toEqual(['Respondé.'])
    expect(h.seen[1]?.resume?.message).toBe(
      'Mensaje de <@U2> en el hilo:\n¿y el otro?\n\nRespondé.',
    )
    // La conversación sigue siendo de quien la abrió.
    expect(h.store.get('helper|C1:10.0', h.time())?.opened_by).toBe('U1')
  })

  it('in a DM or private channel, only who opened it resumes it', async () => {
    const h = harness()
    await h.run(slack({ author: 'U1', isPrivate: true }))
    await h.run(slack({ author: 'U2', isPrivate: true }))
    await h.run(slack({ author: 'U1', isPrivate: true }))

    // U2 arrancó de cero, sin ver la de U1; U1 retomó la suya.
    expect(h.seen[1]?.resume).toBeUndefined()
    expect(h.seen[2]?.resume?.conversation).toEqual(['Respondé.'])
  })

  it('another person in a private thread gets a conversation apart, which they resume later', async () => {
    const h = harness()
    await h.run(slack({ author: 'U1', isPrivate: true }))
    await h.run(slack({ author: 'U2', isPrivate: true }))
    await h.run(slack({ author: 'U2', isPrivate: true, text: 'sigo yo' }))

    expect(h.seen[2]?.resume?.conversation).toEqual(['Respondé.'])
    expect(h.store.get('helper|C1:10.0|U2', h.time())?.opened_by).toBe('U2')
  })

  it('another thread is another conversation', async () => {
    const h = harness()
    await h.run(slack({ author: 'U1', isPrivate: false }))
    await h.run(slack({ author: 'U1', isPrivate: false, thread: '99.0' }))
    expect(h.seen[1]?.resume).toBeUndefined()
  })

  it('an expired conversation starts from scratch, and is deleted', async () => {
    const h = harness()
    await h.run(slack({ author: 'U1', isPrivate: false }))
    h.advance(POLICY.ttlDays * DAY_MS + 1)
    await h.run(slack({ author: 'U1', isPrivate: false }))
    expect(h.seen[1]?.resume).toBeUndefined()
  })

  it('activity renews it: within the TTL of the last turn, it resumes', async () => {
    const h = harness()
    await h.run(slack({ author: 'U1', isPrivate: false }))
    h.advance(5 * DAY_MS)
    await h.run(slack({ author: 'U1', isPrivate: false }))
    h.advance(5 * DAY_MS)
    await h.run(slack({ author: 'U1', isPrivate: false }))
    expect(h.seen[2]?.resume?.conversation).toHaveLength(2)
  })

  it('a run that fails saves nothing: the previous one stays', async () => {
    const h = harness()
    await h.run(slack({ author: 'U1', isPrivate: false }))
    h.failing()
    await expect(h.run(slack({ author: 'U1', isPrivate: false }))).rejects.toThrow()
    expect(h.store.get('helper|C1:10.0', h.time())?.conversation).toEqual(['Respondé.'])
  })

  it('a message that is not from Slack runs as always', async () => {
    const h = harness()
    expect(
      await h.memory.open({ agentId: 'helper', policy: POLICY, event: createEvent('x', {}) }),
    ).toBeUndefined()
  })
})

describe('AgentConversations — what is injected while it runs', () => {
  const open = (memory: AgentConversations, event: DomainEvent) =>
    memory.open({ agentId: 'helper', policy: POLICY, event })

  it('the same thread is admitted; another thread is not', async () => {
    const { memory } = harness()
    const lease = await open(memory, slack({ author: 'U1', isPrivate: false }))
    expect(lease?.admits(slack({ author: 'U2', isPrivate: false }))).toBe(true)
    expect(lease?.admits(slack({ author: 'U1', isPrivate: false, thread: '99.0' }))).toBe(false)
    expect(lease?.admits(createEvent('issue_comment', {}))).toBe(false)
    lease?.release()
  })

  it('in a private channel, only the same person is admitted', async () => {
    const { memory } = harness()
    const lease = await open(memory, slack({ author: 'U1', isPrivate: true }))
    expect(lease?.admits(slack({ author: 'U1', isPrivate: true }))).toBe(true)
    expect(lease?.admits(slack({ author: 'U2', isPrivate: true }))).toBe(false)
    lease?.release()
  })
})

describe('AgentConversations — one run at a time per conversation', () => {
  it('a second run of the same conversation waits for the first to release it', async () => {
    const { memory } = harness()
    const first = await memory.open({
      agentId: 'helper',
      policy: POLICY,
      event: slack({ author: 'U1', isPrivate: false }),
    })
    let second: Awaited<ReturnType<AgentConversations['open']>> | 'pending' = 'pending'
    const opening = memory
      .open({ agentId: 'helper', policy: POLICY, event: slack({ author: 'U2', isPrivate: false }) })
      .then((lease) => {
        second = lease
      })
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(second).toBe('pending')

    await first?.save('fake', { conversation: ['uno'], turns: 1 })
    first?.release()
    await opening
    // Retoma lo que dejó la primera.
    expect(
      (second as unknown as { stored?: { conversation: unknown } }).stored?.conversation,
    ).toEqual(['uno'])
  })

  it('another conversation does not wait', async () => {
    const { memory } = harness()
    const first = await memory.open({
      agentId: 'helper',
      policy: POLICY,
      event: slack({ author: 'U1', isPrivate: true }),
    })
    const other = await memory.open({
      agentId: 'helper',
      policy: POLICY,
      event: slack({ author: 'U2', isPrivate: true }),
    })
    expect(other?.id).not.toBe(first?.id)
    first?.release()
    other?.release()
  })

  it('past waitMs (a hung run), it starts from scratch and does not save', async () => {
    const { memory, store, time } = harness({ waitMs: 10 })
    const first = await memory.open({
      agentId: 'helper',
      policy: POLICY,
      event: slack({ author: 'U1', isPrivate: false }),
    })
    await first?.save('fake', { conversation: ['uno'], turns: 1 })
    const late = await memory.open({
      agentId: 'helper',
      policy: POLICY,
      event: slack({ author: 'U2', isPrivate: false }),
    })
    expect(late?.stored).toBeUndefined()
    await late?.save('fake', { conversation: ['pisada'], turns: 1 })
    expect(store.get('helper|C1:10.0', time())?.conversation).toEqual(['uno'])
    late?.release()
    first?.release()
  })
})

describe('conversationId', () => {
  it('is the thread in public, and the thread plus the author in private', () => {
    const turn = { threadKey: 'C1:1.0', author: 'U1', text: '', isPrivate: false }
    expect(conversationId('a', turn)).toBe('a|C1:1.0')
    expect(conversationId('a', { ...turn, isPrivate: true })).toBe('a|C1:1.0|U1')
  })
})
