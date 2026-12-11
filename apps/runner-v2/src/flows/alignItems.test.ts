import { describe, expect, it } from 'bun:test'
import { alignItems } from './alignItems.js'

describe('alignItems', () => {
  it('keeps every item of equal lists', () => {
    expect(alignItems(['a', 'b'], ['a', 'b'])).toEqual([
      { kind: 'keep', index: 0 },
      { kind: 'keep', index: 1 },
    ])
  })

  it('inserts what is new between the items that stay', () => {
    expect(alignItems(['a', 'c'], ['a', 'b', 'x', 'c'])).toEqual([
      { kind: 'keep', index: 0 },
      { kind: 'insert', after: ['b', 'x'] },
      { kind: 'keep', index: 1 },
    ])
  })

  it('removes what is gone and compares items by value', () => {
    expect(alignItems([{ a: 1 }, { b: 2 }], [{ b: 2 }])).toEqual([
      { kind: 'remove', index: 0 },
      { kind: 'keep', index: 1 },
    ])
  })

  it('takes an item that leaves and one that enters in the same place as a change', () => {
    expect(alignItems(['a', 'b', 'c'], ['a', 'B', 'c', 'd'])).toEqual([
      { kind: 'keep', index: 0 },
      { kind: 'change', index: 1, after: 'B' },
      { kind: 'keep', index: 2 },
      { kind: 'insert', after: ['d'] },
    ])
  })

  it('moves an item as a removal and an insertion', () => {
    const steps = alignItems(['a', 'b', 'c'], ['c', 'a', 'b'])
    expect(steps.filter((step) => step.kind === 'keep')).toHaveLength(2)
    expect(steps).toContainEqual({ kind: 'insert', after: ['c'] })
    expect(steps).toContainEqual({ kind: 'remove', index: 2 })
  })
})
