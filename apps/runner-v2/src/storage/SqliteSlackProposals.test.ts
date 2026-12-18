import { Database } from 'bun:sqlite'
import { describe, expect, it } from 'bun:test'
import type { NewSlackProposal } from '../assistant/slack/SlackProposalStore.js'
import { SqliteSlackProposals } from './SqliteSlackProposals.js'

const row = (over: Partial<NewSlackProposal> = {}): NewSlackProposal => ({
  id: 'a'.repeat(32),
  expires_at: 10_000,
  key_id: 'k1',
  channel: 'C1',
  thread_ts: '1.0',
  requester: 'U1',
  requester_login: 'alice',
  ref: 'acme/api#7',
  kind: 'move',
  payload_json: '{"kind":"move"}',
  payload_hash: 'h',
  choices: ['confirm', 'cancel'],
  ...over,
})

const store = (at = '2026-12-01T10:00:00Z') =>
  new SqliteSlackProposals(new Database(':memory:'), () => new Date(at))

describe('SqliteSlackProposals', () => {
  it('keeps a proposal pending until it is published and decided', () => {
    const s = store()
    s.add(row())
    expect(s.get('a'.repeat(32))).toMatchObject({
      status: 'pending',
      choices: ['confirm', 'cancel'],
      requester_login: 'alice',
    })
    expect(s.get('a'.repeat(32))?.message_ts).toBeUndefined()
    s.published('a'.repeat(32), '5.5')
    s.published('a'.repeat(32), '6.6')
    expect(s.get('a'.repeat(32))?.message_ts).toBe('5.5')
    expect(s.holdsMessage('C1', '5.5')).toBe(true)
    expect(s.holdsMessage('C1', '6.6')).toBe(false)
    expect(s.holdsMessage('C2', '5.5')).toBe(false)
  })

  it('claims once: a second click loses, and it cannot be claimed after finishing', () => {
    const s = store()
    s.add(row())
    const id = 'a'.repeat(32)
    expect(s.claim(id, 'executing', { login: 'alice', slack: 'U1' })).toBe(true)
    expect(s.claim(id, 'executing', { login: 'bob', slack: 'U2' })).toBe(false)
    expect(s.claim(id, 'cancelled', { login: 'bob', slack: 'U2' })).toBe(false)
    s.finish(id, 'done', 'movida')
    expect(s.get(id)).toMatchObject({
      status: 'done',
      decided_by: 'alice',
      decided_slack: 'U1',
      result: 'movida',
    })
    expect(s.claim(id, 'executing', { login: 'alice', slack: 'U1' })).toBe(false)
  })

  it('does not finish what is not executing, and expires only pending ones', () => {
    const s = store()
    s.add(row())
    const id = 'a'.repeat(32)
    s.finish(id, 'done', 'x')
    expect(s.get(id)?.status).toBe('pending')
    s.expire(id)
    expect(s.get(id)?.status).toBe('expired')
    expect(s.claim(id, 'executing', { login: 'alice', slack: 'U1' })).toBe(false)
  })

  it('counts pending, not expired, by requester or channel', () => {
    const s = store()
    s.add(row({ id: '1'.repeat(32) }))
    s.add(row({ id: '2'.repeat(32), requester: 'U2' }))
    s.add(row({ id: '3'.repeat(32), channel: 'C2', expires_at: 500 }))
    expect(s.pendingCount({ requester: 'U1' }, 1_000)).toBe(1)
    expect(s.pendingCount({ channel: 'C1' }, 1_000)).toBe(2)
    expect(s.pendingCount({ channel: 'C2' }, 100)).toBe(1)
    expect(s.pendingCount({ channel: 'C2' }, 1_000)).toBe(0)
  })

  it('prunes old decided or expired rows, not live pending ones', () => {
    const s = store('2026-01-01T00:00:00Z')
    const far = Date.parse('2027-01-01T00:00:00Z')
    s.add(row({ id: '1'.repeat(32) }))
    s.add(row({ id: '2'.repeat(32), expires_at: far }))
    s.claim('1'.repeat(32), 'cancelled', { login: 'alice', slack: 'U1' })
    s.prune('2026-06-01T00:00:00Z')
    expect(s.get('1'.repeat(32))).toBeUndefined()
    expect(s.get('2'.repeat(32))?.status).toBe('pending')
  })
})
