import { Database } from 'bun:sqlite'
import { afterEach, describe, expect, it } from 'bun:test'
import { SAMPLES_PER_TYPE } from '../app/EventSamples.js'
import { SqliteEventSamples } from './SqliteEventSamples.js'

const databases: Database[] = []
afterEach(() => {
  for (const database of databases.splice(0)) database.close()
})

function open() {
  const database = new Database(':memory:')
  databases.push(database)
  return new SqliteEventSamples(database)
}

const sample = (type: string, n: number) => ({
  type,
  recordedAt: new Date(Date.UTC(2026, 0, 1, 0, 0, n)).toISOString(),
  payload: { n },
})

describe('SqliteEventSamples', () => {
  it('keeps the last 20 per (installation, type), newest first', () => {
    const samples = open()
    for (let n = 0; n < SAMPLES_PER_TYPE + 5; n++) samples.record(42, sample('issue_comment', n))
    const kept = samples.list(42, 'issue_comment')
    expect(kept).toHaveLength(SAMPLES_PER_TYPE)
    expect(kept[0]?.payload).toEqual({ n: SAMPLES_PER_TYPE + 4 })
    expect(kept.at(-1)?.payload).toEqual({ n: 5 })
  })

  it('prunes per installation and per type, not across them', () => {
    const samples = open()
    for (let n = 0; n < SAMPLES_PER_TYPE + 3; n++) samples.record(42, sample('issue_comment', n))
    samples.record(42, sample('issue.created', 0))
    samples.record(7, sample('issue_comment', 0))
    expect(samples.counts(42)).toEqual({ issue_comment: SAMPLES_PER_TYPE, 'issue.created': 1 })
    expect(samples.counts(7)).toEqual({ issue_comment: 1 })
    expect(samples.list(7, 'issue_comment')).toEqual([sample('issue_comment', 0)])
    expect(samples.list(9, 'issue_comment')).toEqual([])
  })

  it('a smaller keep prunes to it', () => {
    const database = new Database(':memory:')
    databases.push(database)
    const samples = new SqliteEventSamples(database, 2)
    for (let n = 0; n < 4; n++) samples.record(1, sample('x', n))
    expect(samples.list(1, 'x').map((s) => s.payload.n)).toEqual([3, 2])
  })
})
