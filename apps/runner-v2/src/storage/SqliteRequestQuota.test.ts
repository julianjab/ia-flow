import { Database } from 'bun:sqlite'
import { describe, expect, it } from 'bun:test'
import { SqliteRequestQuota } from './SqliteRequestQuota.js'

const key = (extra: Partial<{ day: string; channel: string; agent: string }> = {}) => ({
  day: '2026-12-14',
  channel: 'C0DEV',
  agent: 'reviewer',
  ...extra,
})

describe('SqliteRequestQuota', () => {
  it('takes up to the limit per day, channel and agent', () => {
    const quota = new SqliteRequestQuota(new Database(':memory:'))
    expect(quota.take(key(), 2)).toBe(true)
    expect(quota.take(key(), 2)).toBe(true)
    expect(quota.take(key(), 2)).toBe(false)
    // Otro agente, otro canal: su propia cuenta.
    expect(quota.take(key({ agent: 'triage' }), 2)).toBe(true)
    expect(quota.take(key({ channel: 'C0WEB' }), 2)).toBe(true)
  })

  it('a new day starts from zero, and drops the old days', () => {
    const database = new Database(':memory:')
    const quota = new SqliteRequestQuota(database)
    quota.take(key(), 1)
    expect(quota.take(key(), 1)).toBe(false)
    expect(quota.take(key({ day: '2026-12-15' }), 1)).toBe(true)
    const days = database.query<{ day: string }, []>('SELECT day FROM slack_request_quota').all()
    expect(days).toEqual([{ day: '2026-12-15' }])
  })

  it('a limit of 0 takes nothing', () => {
    expect(new SqliteRequestQuota(new Database(':memory:')).take(key(), 0)).toBe(false)
  })

  it('survives a restart on the same database', () => {
    const database = new Database(':memory:')
    new SqliteRequestQuota(database).take(key(), 1)
    expect(new SqliteRequestQuota(database).take(key(), 1)).toBe(false)
  })
})
