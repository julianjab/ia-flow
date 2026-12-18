import {
  type AgentConversationPolicy,
  type ConversationMemory,
  createEvent,
  EventBus,
  ProviderRegistry,
} from '@ia-flow/agent-engine'
import { describe, expect, it } from 'vitest'
import { DefinitionPipelineSource } from '../DefinitionSource.js'
import { AgentDoc } from '../schema.js'
import { MemorySource, pipelineDoc } from './memory.js'

const agentDoc = (conversation?: Record<string, unknown>) => ({
  id: 'helper',
  provider: 'fake',
  prompt: 'Respondé.',
  ...(conversation ? { conversation } : {}),
})

/** Corre el agente de la fuente y devuelve con qué política abrió su conversación. */
async function openedWith(conversation?: Record<string, unknown>) {
  const policies: AgentConversationPolicy[] = []
  const memory: ConversationMemory = {
    open: async ({ policy }) => {
      policies.push(policy)
      return undefined
    },
  }
  const providers = new ProviderRegistry().register({
    id: 'fake',
    run: async () => ({ outcome: 'success' }),
  })
  const pipelines = new DefinitionPipelineSource(
    new MemorySource({
      id: 's',
      agents: [{ path: 'mem:agents/helper', doc: agentDoc(conversation) as never }],
      pipelines: [pipelineDoc({ id: 'chat', on: ['slack.message'], do: [{ agent: 'helper' }] })],
    }),
    { providers } as never,
  )
  const [pipeline] = pipelines.list()
  await pipeline?.execute({
    event: createEvent('slack.message', {}),
    steps: {},
    bus: new EventBus(),
    pipelineId: 'chat',
    conversations: memory,
  })
  return policies
}

describe('conversation: on an agent (YAML)', () => {
  it('fills the defaults the YAML leaves out', async () => {
    expect(await openedWith({ by: 'slack.thread', ttlDays: 3 })).toEqual([
      { by: 'slack.thread', ttlDays: 3, maxTokens: 40_000, maxToolResultChars: 2_000 },
    ])
  })

  it('without it, the agent never opens a conversation', async () => {
    expect(await openedWith()).toEqual([])
  })

  it('validates by and the limits', () => {
    expect(AgentDoc.safeParse(agentDoc({ by: 'slack.thread' })).success).toBe(true)
    expect(AgentDoc.safeParse(agentDoc({ by: 'github.issue' })).success).toBe(false)
    expect(AgentDoc.safeParse(agentDoc({ by: 'slack.thread', ttlDays: 0 })).success).toBe(false)
    expect(AgentDoc.safeParse(agentDoc({ by: 'slack.thread', ttlDays: 365 })).success).toBe(false)
    expect(AgentDoc.safeParse(agentDoc({ by: 'slack.thread', maxTokens: 10 })).success).toBe(false)
    expect(AgentDoc.safeParse(agentDoc({ by: 'slack.thread', extra: 1 })).success).toBe(false)
  })
})
