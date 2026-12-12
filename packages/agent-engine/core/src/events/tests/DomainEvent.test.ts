import { describe, expect, it } from 'vitest'
import { createEvent, deriveEvent, originOf } from '../DomainEvent.js'

describe('createEvent', () => {
  it('defaults depth to 0 and stamps occurredAt', () => {
    const event = createEvent('github.issue.opened', { title: 'x' })
    expect(event.type).toBe('github.issue.opened')
    expect(event.payload).toEqual({ title: 'x' })
    expect(event.depth).toBe(0)
    expect(event.scope).toBeUndefined()
    expect(typeof event.occurredAt).toBe('string')
    expect(new Date(event.occurredAt).toString()).not.toBe('Invalid Date')
  })

  it('accepts explicit scope/depth/occurredAt overrides', () => {
    const event = createEvent(
      'slack.message',
      { text: 'hi' },
      { scope: { channel: 'C1' }, depth: 2, occurredAt: '2026-01-01T00:00:00.000Z' },
    )
    expect(event.scope).toEqual({ channel: 'C1' })
    expect(event.depth).toBe(2)
    expect(event.occurredAt).toBe('2026-01-01T00:00:00.000Z')
  })
})

describe('deriveEvent', () => {
  it('increments depth relative to the parent event', () => {
    const parent = createEvent('a', {}, { depth: 3 })
    const child = deriveEvent(parent, 'b', { x: 1 })
    expect(child.depth).toBe(4)
    expect(child.type).toBe('b')
    expect(child.payload).toEqual({ x: 1 })
  })

  it('allows overriding scope on the derived event', () => {
    const parent = createEvent('a', {})
    const child = deriveEvent(parent, 'b', {}, { scope: { tripId: 't1' } })
    expect(child.scope).toEqual({ tripId: 't1' })
  })

  it('inherits the parent scope when no explicit scope is given', () => {
    const parent = createEvent('a', {}, { scope: { repo: 'x' } })
    const child = deriveEvent(parent, 'b', {})
    expect(child.scope).toEqual({ repo: 'x' })
  })

  it('an explicit scope wins over the inherited one, even an empty object', () => {
    const parent = createEvent('a', {}, { scope: { repo: 'x' } })
    const child = deriveEvent(parent, 'b', {}, { scope: {} })
    expect(child.scope).toEqual({})
  })

  it('stays undefined when neither the parent nor the derived event declare a scope', () => {
    const parent = createEvent('a', {})
    const child = deriveEvent(parent, 'b', {})
    expect(child.scope).toBeUndefined()
  })
})

describe('event ids', () => {
  it('each event gets its own id, unless one is given (a replay)', () => {
    const a = createEvent('a', {})
    const b = createEvent('a', {})
    expect(a.id).toMatch(/^[0-9a-f-]{36}$/)
    expect(b.id).not.toBe(a.id)
    expect(createEvent('a', {}, { id: 'replayed' }).id).toBe('replayed')
    expect(a.parentId).toBeUndefined()
  })

  it('a derived event points to its parent and has an id of its own', () => {
    const parent = createEvent('a', {})
    const child = deriveEvent(parent, 'b', {})
    expect(child.parentId).toBe(parent.id)
    expect(child.id).not.toBe(parent.id)
  })
})

describe('lineage', () => {
  it('a raw event is its own origin and carries no lineage', () => {
    const raw = createEvent('a', {})
    expect(originOf(raw)).toBe(raw.id)
    expect(raw.originId).toBeUndefined()
    expect(raw.lineage).toBeUndefined()
  })

  it('originOf returns the explicit originId when there is one', () => {
    expect(originOf({ id: 'child', originId: 'root' })).toBe('root')
  })

  it('a derived event inherits the origin and appends the parent type to the lineage', () => {
    const raw = createEvent('a', {})
    const b = deriveEvent(raw, 'b', {})
    const c = deriveEvent(b, 'c', {})
    expect(b.originId).toBe(raw.id)
    expect(b.lineage).toEqual(['a'])
    expect(c.originId).toBe(raw.id)
    expect(c.lineage).toEqual(['a', 'b'])
  })

  it('does not mutate the parent lineage', () => {
    const b = deriveEvent(createEvent('a', {}), 'b', {})
    deriveEvent(b, 'c', {})
    expect(b.lineage).toEqual(['a'])
  })

  it('createEvent keeps an explicit originId and drops an empty lineage', () => {
    const event = createEvent('a', {}, { originId: 'root', lineage: [] })
    expect(event.originId).toBe('root')
    expect(event.lineage).toBeUndefined()
  })

  it('a derived event does not inherit the dedupeKey: it is another event', () => {
    const raw = createEvent('a', {}, { dedupeKey: 'github:d-1' })
    expect(raw.dedupeKey).toBe('github:d-1')
    expect(deriveEvent(raw, 'b', {}).dedupeKey).toBeUndefined()
  })
})
