import { describe, expect, it } from 'vitest'
import { createEvent, type DomainEvent, deriveEvent } from '../DomainEvent.js'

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

describe('deriveEvent — the task of the parent payload', () => {
  it('inherits the task of the parent payload (owner, repo, number, item, task, pr) and nothing else', () => {
    const parent = createEvent('issue.labeled', {
      owner: 'acme',
      repo: 'tienda-web',
      number: 7,
      item: { labels: ['ai-flow'] },
      task: { branch: 'feat/x' },
      pr: { number: 12 },
      label: 'ai-flow',
      body: 'hola',
    })
    const child = deriveEvent(parent, 'pipeline.build.exhausted', { counter: 'loop', max: 3 })
    expect(child.payload).toEqual({
      owner: 'acme',
      repo: 'tienda-web',
      number: 7,
      item: { labels: ['ai-flow'] },
      task: { branch: 'feat/x' },
      pr: { number: 12 },
      counter: 'loop',
      max: 3,
    })
  })

  it('the derived event own fields win over the inherited ones', () => {
    const parent = createEvent('a', { owner: 'acme', repo: 'tienda-web', number: 7 })
    const child = deriveEvent(parent, 'b', { repo: 'otro', number: 9 })
    expect(child.payload).toEqual({ owner: 'acme', repo: 'otro', number: 9 })
  })

  it('a field the derived event declares as undefined stays its own', () => {
    const parent = createEvent('a', { number: 7 })
    const child = deriveEvent(parent, 'b', { number: undefined })
    expect(child.payload).toEqual({ number: undefined })
  })

  it('leaves a non-object payload (or parent payload) as is', () => {
    const parent = createEvent('a', { number: 7 })
    expect(deriveEvent(parent, 'b', ['x']).payload).toEqual(['x'])
    expect(
      deriveEvent(createEvent<unknown>('a', 'texto') as DomainEvent, 'b', { x: 1 }).payload,
    ).toEqual({
      x: 1,
    })
  })
})
