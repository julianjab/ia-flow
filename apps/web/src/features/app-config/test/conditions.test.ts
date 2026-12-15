import { describe, expect, it } from 'vitest'
import {
  isNotEcho,
  NOT_ECHO,
  namedNodeOf,
  nodeOf,
  rootOf,
  rootOfNamed,
  rowOf,
  rowsOf,
} from '../model/conditions'

const leaf = (field: string, op: string, value?: unknown) => ({
  field,
  op,
  ...(value !== undefined ? { value } : {}),
})

/** Abrir y guardar sin tocar nada deja el `when` igual. */
const roundTrip = (rows: unknown[]) => rowsOf(rootOf(rows))

describe('el when como árbol de Sólo si', () => {
  it('Todas: las filas tal cual', () => {
    const rows = [leaf('column', 'eq', 'Build'), leaf('labels', 'contains', 'bug')]
    const root = rootOf(rows)
    expect(root).toMatchObject({ mode: 'all', negate: false })
    expect(root.items.map((i) => i.kind)).toEqual(['leaf', 'leaf'])
    expect(roundTrip(rows)).toEqual(rows)
  })

  it('Alguna y No son una sola fila any / not', () => {
    const any = [{ any: [leaf('a', 'eq', 1), leaf('b', 'exists')] }]
    expect(rootOf(any)).toMatchObject({ mode: 'any', negate: false })
    expect(roundTrip(any)).toEqual(any)
    const notAll = [{ not: { all: [leaf('a', 'eq', 1), leaf('b', 'eq', 2)] } }]
    expect(rootOf(notAll)).toMatchObject({ mode: 'all', negate: true })
    expect(roundTrip(notAll)).toEqual(notAll)
  })

  it('varios valores en «es» son in, y en «no es», notIn', () => {
    const node = nodeOf(leaf('column', 'in', ['Build', 'Review']))
    expect(node).toEqual({ kind: 'leaf', field: 'column', op: 'eq', values: ['Build', 'Review'] })
    expect(rowOf({ kind: 'leaf', field: 'column', op: 'neq', values: ['A', 'B'] })).toEqual(
      leaf('column', 'notIn', ['A', 'B']),
    )
    expect(rowOf({ kind: 'leaf', field: 'column', op: 'eq', values: ['A'] })).toEqual(
      leaf('column', 'eq', 'A'),
    )
    expect(rowOf({ kind: 'leaf', field: 'pr', op: 'exists', values: ['x'] })).toEqual(
      leaf('pr', 'exists'),
    )
  })

  it('grupos anidados, guardadas y su negación', () => {
    const rows = [
      { ref: 'owned' },
      { not: { ref: 'is-bot' } },
      { any: [leaf('a', 'eq', 1), { all: [leaf('b', 'eq', 2)] }] },
    ]
    const root = rootOf(rows)
    expect(root.items[0]).toEqual({ kind: 'ref', id: 'owned', negate: false })
    expect(root.items[1]).toEqual({ kind: 'ref', id: 'is-bot', negate: true })
    expect(root.items[2]).toMatchObject({ kind: 'group', mode: 'any' })
    expect(roundTrip(rows)).toEqual(rows)
  })

  it('un not de una sola condición es un grupo negado', () => {
    expect(nodeOf({ not: leaf('a', 'eq', 1) })).toEqual({
      kind: 'group',
      mode: 'all',
      negate: true,
      items: [{ kind: 'leaf', field: 'a', op: 'eq', values: [1] }],
    })
  })

  it('lo que no sabe dibujar lo conserva tal cual', () => {
    const odd = [
      leaf('a', 'eq', 1),
      { ...leaf('b', 'eq', 2), logic: 'or' },
      { field: 'c', op: 'eq', valueFrom: 'd' },
    ]
    const root = rootOf(odd)
    expect(root.items.every((i) => i.kind === 'raw')).toBe(true)
    expect(roundTrip(odd)).toEqual(odd)
    expect(nodeOf('texto')).toEqual({ kind: 'raw', row: 'texto' })
  })

  it('sin condiciones, el flujo no lleva when', () => {
    expect(rowsOf(rootOf(undefined))).toBeUndefined()
    expect(rowsOf({ kind: 'group', mode: 'any', negate: false, items: [] })).toBeUndefined()
  })

  it('reconoce «No es eco»', () => {
    expect(isNotEcho(nodeOf(rowOf(NOT_ECHO)))).toBe(true)
    expect(isNotEcho(nodeOf(leaf('author', 'eq', 'marta')))).toBe(false)
  })
})

describe('las condiciones con nombre', () => {
  it('una sola fila de Todas se guarda como esa fila; varias, como el grupo', () => {
    const one = rootOf([leaf('assignee', 'exists')])
    expect(namedNodeOf(one)).toEqual(leaf('assignee', 'exists'))
    const two = rootOf([{ any: [leaf('a', 'eq', 1), leaf('b', 'eq', 2)] }])
    expect(namedNodeOf(two)).toEqual({ any: [leaf('a', 'eq', 1), leaf('b', 'eq', 2)] })
    expect(namedNodeOf(rootOf([]))).toBeUndefined()
  })

  it('se abre sin su id, descripción ni avisos', () => {
    const doc = {
      id: 'owned',
      description: 'Con dueño',
      on: ['task.column'],
      ...leaf('assignee', 'exists'),
    }
    const root = rootOfNamed(doc)
    expect(root.items).toEqual([{ kind: 'leaf', field: 'assignee', op: 'exists', values: [] }])
    expect(namedNodeOf(root)).toEqual(leaf('assignee', 'exists'))
  })
})
