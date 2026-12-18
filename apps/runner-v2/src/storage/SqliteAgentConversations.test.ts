import { Database } from 'bun:sqlite'
import { describe, expect, it } from 'bun:test'
import type { AgentConversationRow } from '../engine/agentConversations.js'
import { SqliteAgentConversations } from './SqliteAgentConversations.js'

const row = (over: Partial<AgentConversationRow> = {}): AgentConversationRow => ({
  id: 'helper|C1:1.0',
  agent: 'helper',
  thread_key: 'C1:1.0',
  opened_by: 'U1',
  is_private: false,
  provider: 'anthropic-api',
  conversation: [{ role: 'user', content: 'hola' }],
  turns: 1,
  expires_at: 1_000,
  ...over,
})

describe('SqliteAgentConversations', () => {
  it('saves and reads back a conversation, which survives a new connection', () => {
    const database = new Database(':memory:')
    new SqliteAgentConversations(database).save(row({ is_private: true }), 0)
    expect(new SqliteAgentConversations(database).get('helper|C1:1.0', 10)).toEqual(
      row({ is_private: true }),
    )
  })

  it('a new save replaces the conversation and its expiry, not who opened it', () => {
    const store = new SqliteAgentConversations(new Database(':memory:'))
    store.save(row(), 0)
    store.save(row({ opened_by: 'U2', turns: 3, conversation: ['x'], expires_at: 5_000 }), 100)
    expect(store.get('helper|C1:1.0', 2_000)).toMatchObject({
      opened_by: 'U1',
      turns: 3,
      conversation: ['x'],
      expires_at: 5_000,
    })
  })

  it('an expired one is not returned, and is deleted', () => {
    const store = new SqliteAgentConversations(new Database(':memory:'))
    store.save(row(), 0)
    expect(store.get('helper|C1:1.0', 1_000)).toBeUndefined()
    expect(store.delete('helper|C1:1.0')).toBe(false)
  })

  it('prune deletes the expired ones only', () => {
    const store = new SqliteAgentConversations(new Database(':memory:'))
    store.save(row({ id: 'a', expires_at: 100 }), 0)
    store.save(row({ id: 'b', expires_at: 900 }), 0)
    expect(store.prune(500)).toBe(1)
    expect(store.get('b', 500)).toBeDefined()
  })

  it('delete removes one', () => {
    const store = new SqliteAgentConversations(new Database(':memory:'))
    store.save(row(), 0)
    expect(store.delete('helper|C1:1.0')).toBe(true)
    expect(store.get('helper|C1:1.0', 0)).toBeUndefined()
  })
})
