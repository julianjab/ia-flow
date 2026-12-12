import { describe, expect, it } from 'bun:test'
import { canonicalRows, normalForm } from './conditions.js'

const a = { field: 'a', op: 'exists' } as const
const b = { field: 'b', op: 'exists' } as const
const c = { field: 'c', op: 'exists' } as const

describe('canonicalRows', () => {
  it('sin «o», las mismas filas sin logic', () => {
    expect(canonicalRows([a, { ...b, logic: 'and' }])).toEqual([a, b])
    expect(canonicalRows(undefined)).toEqual([])
  })

  it('el pliegue queda explícito: `a y b o c` es `(a y b) o c`', () => {
    expect(canonicalRows([a, b, { ...c, logic: 'or' }])).toEqual([{ any: [{ all: [a, b] }, c] }])
    expect(canonicalRows([a, { ...b, logic: 'or' }, c])).toEqual([{ any: [a, b] }, c])
  })

  it('un «o» encadenado es un solo any, y los grupos se abren', () => {
    expect(canonicalRows([a, { ...b, logic: 'or' }, { ...c, logic: 'or' }])).toEqual([
      { any: [a, b, c] },
    ])
    expect(canonicalRows([{ all: [a, b] }, c])).toEqual([a, b, c])
    expect(canonicalRows([{ any: [a, { any: [b, c] }] }])).toEqual([{ any: [a, b, c] }])
  })
})

describe('normalForm', () => {
  it('no mira el orden de una conjunción ni de un any', () => {
    expect(normalForm([a, { any: [b, c] }])).toEqual(normalForm([{ any: [c, b] }, a]))
    expect(normalForm([a, b, { ...c, logic: 'or' }])).toEqual(
      normalForm([{ any: [c, { all: [b, a] }] }]),
    )
  })

  it('distingue lo que significa distinto', () => {
    expect(normalForm([a, b, { ...c, logic: 'or' }])).not.toEqual(normalForm([a, { any: [b, c] }]))
  })
})
