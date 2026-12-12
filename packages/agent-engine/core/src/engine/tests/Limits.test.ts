import { describe, expect, it } from 'vitest'
import { createEvent, deriveEvent } from '../../events/DomainEvent.js'
import { limitMismatch, type TypeEdge, typeCycles } from '../Limits.js'

describe('limitMismatch', () => {
  it('lets an event through when there are no limits', () => {
    expect(limitMismatch(createEvent('a', {}, { depth: 50 }), undefined, {})).toBeUndefined()
  })

  it('cuts a type repeated in the chain, whatever the settings', () => {
    const a = createEvent('a', {})
    const again = deriveEvent(deriveEvent(a, 'b', {}), 'a', {})
    expect(limitMismatch(again, undefined, {})).toBe('tipo repetido en la cadena: a → b → a')
  })

  it('cuts by depth only when the event is deeper than the limit', () => {
    const org = { maxDepth: 1 }
    const at = createEvent('x', {}, { depth: 1 })
    const past = createEvent('x', {}, { depth: 2 })
    expect(limitMismatch(at, undefined, { org })).toBeUndefined()
    expect(limitMismatch(past, undefined, { org })).toContain('tope de profundidad (1, de la org)')
  })

  it('maxDepth 0 lets only the raw event run', () => {
    const org = { maxDepth: 0 }
    expect(limitMismatch(createEvent('x', {}), undefined, { org })).toBeUndefined()
    expect(limitMismatch(createEvent('x', {}, { depth: 1 }), undefined, { org })).toBeDefined()
  })

  it('the pipeline limit wins over the org one, higher or lower', () => {
    const event = createEvent('x', {}, { depth: 3 })
    expect(limitMismatch(event, { maxDepth: 5 }, { org: { maxDepth: 1 } })).toBeUndefined()
    expect(limitMismatch(event, { maxDepth: 2 }, { org: { maxDepth: 9 } })).toContain(
      'de la pipeline',
    )
  })

  it('falls back to the org limit for a key the pipeline does not set', () => {
    const event = createEvent('x', {}, { depth: 3 })
    expect(limitMismatch(event, { maxCostPerOrigin: 1 }, { org: { maxDepth: 1 } })).toContain(
      'de la org',
    )
  })

  it('cuts by cost once the origin has spent the limit (inclusive)', () => {
    const raw = createEvent('x', {}, { id: 'root' })
    const child = deriveEvent(raw, 'y', {})
    const seen: string[] = []
    const originCost = (id: string) => {
      seen.push(id)
      return 2
    }
    expect(limitMismatch(child, undefined, { org: { maxCostPerOrigin: 2 }, originCost })).toBe(
      'tope de costo del origin (US$ 2.00, de la org): lleva US$ 2.00',
    )
    expect(seen).toEqual(['root'])
    expect(
      limitMismatch(child, undefined, { org: { maxCostPerOrigin: 2.01 }, originCost }),
    ).toBeUndefined()
  })

  it('does not apply the cost limit without a cost reader', () => {
    expect(
      limitMismatch(createEvent('x', {}), undefined, { org: { maxCostPerOrigin: 0.01 } }),
    ).toBeUndefined()
  })
})

describe('typeCycles', () => {
  const edge = (pipelineId: string, on: string[], emits: string[]): TypeEdge => ({
    pipelineId,
    on,
    emits,
  })

  it('finds a pipeline that emits the type it listens to', () => {
    expect(typeCycles([edge('p', ['x'], ['x'])]).get('p')).toBe('x → x')
  })

  it('finds a cycle through another pipeline and flags both', () => {
    const cycles = typeCycles([edge('p', ['x'], ['y']), edge('q', ['y'], ['x'])])
    expect(cycles.get('p')).toBe('x → y → x')
    expect(cycles.get('q')).toBe('y → x → y')
  })

  it('reports nothing for a chain without a cycle', () => {
    expect(typeCycles([edge('p', ['x'], ['y']), edge('q', ['y'], ['z'])]).size).toBe(0)
  })

  it('ignores a pipeline that emits other types than it listens to', () => {
    expect(typeCycles([edge('p', ['x'], ['y', 'z'])]).size).toBe(0)
  })

  it('does not flag a pipeline that only feeds a cycle it is not part of', () => {
    const cycles = typeCycles([
      edge('feed', ['a'], ['x']),
      edge('p', ['x'], ['y']),
      edge('q', ['y'], ['x']),
    ])
    expect(cycles.has('feed')).toBe(false)
    expect(cycles.size).toBe(2)
  })

  it('handles empty input and pipelines without emits', () => {
    expect(typeCycles([]).size).toBe(0)
    expect(typeCycles([edge('p', ['x'], [])]).size).toBe(0)
  })
})
