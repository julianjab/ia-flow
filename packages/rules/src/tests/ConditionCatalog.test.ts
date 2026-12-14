import { describe, expect, it } from 'vitest'
import { Condition } from '../Condition.js'
import { type ConditionCatalog, checkCatalog, refsOf, resolveRefs } from '../ConditionCatalog.js'

const epic = { field: 'item.type', op: 'eq', value: 'functional' } as const
const catalog: ConditionCatalog = {
  epic: { ...epic, description: 'Una épica' },
  technical: { not: { ref: 'epic' } },
  human_comment: { on: ['issue_comment'], field: 'author', op: 'neq', value: 'bot' },
}

describe('resolveRefs', () => {
  it('reemplaza cada ref por su nodo, sin description ni on', () => {
    expect(resolveRefs([{ ref: 'technical' }], catalog)).toEqual([{ not: epic }])
  })

  it('el logic del ref pasa al nodo; el de la definición no cuenta', () => {
    const own: ConditionCatalog = { x: { ...epic, logic: 'or' } }

    expect(resolveRefs([{ ref: 'x' }], own)).toEqual([epic])
    expect(resolveRefs([{ ref: 'x', logic: 'or' }], own)).toEqual([{ ...epic, logic: 'or' }])
  })

  it('un ref inexistente dice cuáles hay', () => {
    expect(() => resolveRefs([{ ref: 'nope' }], catalog)).toThrow(
      'condición "nope": no existe — hay: epic, technical, human_comment',
    )
    expect(() => resolveRefs([{ ref: 'toString' }], {})).toThrow(/no existe/)
  })

  it('un ciclo dice el camino', () => {
    const loop: ConditionCatalog = { a: { ref: 'b' }, b: { any: [{ ref: 'a' }] } }

    expect(() => resolveRefs([{ ref: 'a' }], loop)).toThrow('ciclo a → b → a')
  })

  it('con events, una condición con on que no los cubre tira', () => {
    const events = ['issue_comment']

    expect(resolveRefs([{ ref: 'human_comment' }], catalog, { events })).toHaveLength(1)
    expect(() =>
      resolveRefs([{ ref: 'human_comment' }], catalog, { events: [...events, 'issues'] }),
    ).toThrow('vale sobre issue_comment, no sobre issues')
  })

  it('un ref sin resolver no se puede armar', () => {
    expect(() => new Condition({ ref: 'epic' })).toThrow(/sin resolver/)
    expect(() => Condition.leafRows([{ ref: 'epic' }])).toThrow(/sin resolver/)
  })
})

describe('checkCatalog y refsOf', () => {
  it('checkCatalog encuentra un ref roto sin que nadie lo use', () => {
    expect(() => checkCatalog(catalog)).not.toThrow()
    expect(() => checkCatalog({ a: { all: [{ ref: 'b' }] } })).toThrow(
      /condición "a": condición "b": no existe/,
    )
  })

  it('refsOf lista los ids referenciados, también dentro de grupos y not', () => {
    expect(refsOf([{ ref: 'a' }, { any: [{ not: { ref: 'b' } }, { ref: 'a' }] }, epic])).toEqual([
      'a',
      'b',
    ])
  })
})

describe('Condition: not', () => {
  it('niega, se describe y vuelve a su fila', () => {
    const not = new Condition({ not: { any: [epic] }, logic: 'or' })

    expect(not.evaluate({ item: { type: 'functional' } })).toBe(false)
    expect(not.describe({ item: { type: 'x' } })).toBe(
      'not(any(item.type eq "functional" (vino "x")))',
    )
    expect(not.toRow()).toEqual({ not: { any: [epic] }, logic: 'or' })
    expect(not.leaves().map((leaf) => leaf.field)).toEqual(['item.type'])
    expect(Condition.leafRows([{ not: epic }])).toEqual([epic])
  })

  it('la fila de un not no lleva logic', () => {
    expect(() => new Condition({ not: { ...epic, logic: 'or' } })).toThrow(/no lleva logic/)
  })
})
