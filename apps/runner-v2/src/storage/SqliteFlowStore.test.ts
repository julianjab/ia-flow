import { Database } from 'bun:sqlite'
import { describe, expect, it } from 'bun:test'
import type { FlowInput } from '@ia-flow/shared'
import { SqliteFlowStore } from './SqliteFlowStore.js'

function storeAt(times: string[]) {
  let i = 0
  return new SqliteFlowStore(
    new Database(':memory:'),
    () => new Date(times[i++] ?? (times.at(-1) as string)),
  )
}

const input = (over: Partial<FlowInput> = {}): FlowInput => ({
  name: 'Backend',
  paused: false,
  repos: ['o/api'],
  source: { kind: 'issue_status' },
  template: 'basic',
  board: { cards: [], agents: [], manual: [] },
  ...over,
})

describe('SqliteFlowStore', () => {
  it('creates, reads and lists flows in creation order', () => {
    const store = storeAt(['2026-12-10T10:00:00.000Z', '2026-12-10T11:00:00.000Z'])
    const first = store.create(input())
    const second = store.create(input({ name: 'Web', repos: ['o/web'] }))
    expect(first).toEqual({
      ...input(),
      id: first.id,
      created_at: '2026-12-10T10:00:00.000Z',
      updated_at: '2026-12-10T10:00:00.000Z',
    })
    expect(store.get(first.id)).toEqual(first)
    expect(store.list().map((flow) => flow.name)).toEqual(['Backend', 'Web'])
    expect(second.id).not.toBe(first.id)
  })

  it('replaces the whole flow on update and keeps created_at', () => {
    const store = storeAt(['2026-12-10T10:00:00.000Z', '2026-12-10T12:00:00.000Z'])
    const flow = store.create(input())
    const saved = store.update(flow.id, input({ name: 'API', paused: true, repos: [] }))
    expect(saved).toMatchObject({
      name: 'API',
      paused: true,
      repos: [],
      created_at: '2026-12-10T10:00:00.000Z',
      updated_at: '2026-12-10T12:00:00.000Z',
    })
  })

  it('says when there is nothing to update or remove', () => {
    const store = storeAt(['2026-12-10T10:00:00.000Z'])
    expect(store.update('nope', input())).toBeUndefined()
    expect(store.remove('nope')).toBe(false)
    const flow = store.create(input())
    expect(store.remove(flow.id)).toBe(true)
    expect(store.get(flow.id)).toBeUndefined()
  })
})

describe('SqliteFlowStore scopes', () => {
  it('only sees and touches the flows of its own scope', () => {
    const runner = storeAt(['2026-12-10T10:00:00.000Z'])
    const acme = runner.forScope('installation:1')
    const mine = acme.create(input())
    expect(runner.list()).toEqual([])
    expect(runner.get(mine.id)).toBeUndefined()
    expect(runner.remove(mine.id)).toBe(false)
    expect(acme.list().map((flow) => flow.id)).toEqual([mine.id])
  })

  it('reads a flow saved before the cards with an empty board', () => {
    const database = new Database(':memory:')
    const store = new SqliteFlowStore(database)
    const { board: _board, ...old } = input()
    database
      .query(
        'INSERT INTO flow (id, scope, created_at, updated_at, body_json) VALUES (?, ?, ?, ?, ?)',
      )
      .run('old', 'runner', 'a', 'a', JSON.stringify({ ...old, agents: [{ agent: 'x' }] }))
    expect(store.get('old')).toEqual({
      ...input(),
      id: 'old',
      created_at: 'a',
      updated_at: 'a',
    })
  })
})
