import { describe, expect, it } from 'vitest'
import { openNodeSqlite } from '../node.js'
import { SqliteEventSamples } from '../SqliteEventSamples.js'

const sample = (type: string, n: number) => ({
  type,
  eventId: `e-${type}-${n}`,
  payload: { n },
  recordedAt: new Date(2026, 0, 1, 0, 0, n).toISOString(),
})

describe('SqliteEventSamples', () => {
  it('guarda el payload y lo devuelve de la más nueva a la más vieja', () => {
    const samples = new SqliteEventSamples({ database: openNodeSqlite(':memory:') })
    samples.record(sample('github.issue_comment', 1))
    samples.record(sample('github.issue_comment', 2))

    expect(samples.list('github.issue_comment').map((s) => s.payload)).toEqual([{ n: 2 }, { n: 1 }])
    expect(samples.list('github.issue_comment')[0]?.eventId).toBe('e-github.issue_comment-2')
  })

  it('rota por tipo: guarda sólo las últimas perType de cada uno', () => {
    const samples = new SqliteEventSamples({ database: openNodeSqlite(':memory:'), perType: 2 })
    for (let n = 1; n <= 4; n++) samples.record(sample('a', n))
    samples.record(sample('b', 1))

    expect(samples.list('a').map((s) => s.payload.n)).toEqual([4, 3])
    expect(samples.list('b').map((s) => s.payload.n)).toEqual([1])
    expect(samples.types()).toEqual(['a', 'b'])
  })

  it('con perType 0 no guarda nada', () => {
    const samples = new SqliteEventSamples({ database: openNodeSqlite(':memory:'), perType: 0 })
    samples.record(sample('a', 1))

    expect(samples.list('a')).toEqual([])
    expect(samples.types()).toEqual([])
  })
})
