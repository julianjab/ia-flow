import type { SavedCondition } from '@ia-flow/shared'
import { describe, expect, it } from 'vitest'
import { dryRun } from '../dryRun'
import { namedOptions, refIssues, resolveSavedRefs } from '../savedRefs'

const saved = (id: string, extra: Partial<SavedCondition> = {}): SavedCondition => ({
  id,
  name: id.toUpperCase(),
  description: '',
  when: [{ field: 'actor', op: 'neq', value: '{{runner.bot}}' }],
  params: [],
  proposed: [],
  caveats: [],
  seeded: false,
  ...extra,
})

const PAIS = saved('pais', {
  when: [{ field: 'pais', op: 'in', value: '{{params.paises}}' }],
  params: [{ name: 'paises', label: 'Países', type: 'list', default: ['CO'] }],
})
const PIDE = saved('pide', {
  when: [{ field: 'pais', op: 'eq', value: '{{params.pais}}' }],
  params: [{ name: 'pais', label: 'País', type: 'text' }],
})

describe('savedRefs', () => {
  it('ofrece por ref sólo las que no piden parámetros sin default, y nunca la propia', () => {
    expect(namedOptions([saved('a'), PAIS, PIDE], 'a')).toEqual([{ id: 'pais', label: 'PAIS' }])
  })

  it('un ref se reemplaza por el when de la suya, con los defaults y el bot, y conserva su logic', () => {
    const rows = resolveSavedRefs(
      [
        { field: 'x', op: 'eq', value: 1 },
        { ref: 'pais', logic: 'or' },
      ],
      [PAIS],
      'bot[bot]',
    )
    expect(rows).toEqual([
      { field: 'x', op: 'eq', value: 1 },
      { all: [{ field: 'pais', op: 'in', value: ['CO'] }], logic: 'or' },
    ])
  })

  it('resuelve dentro de not y de grupos, y los ref de otra condición guardada', () => {
    const outer = saved('outer', { when: [{ ref: 'a' }] })
    const rows = resolveSavedRefs([{ not: { any: [{ ref: 'outer' }] } }], [outer, saved('a')], 'b')
    expect(rows).toEqual([
      { not: { any: [{ all: [{ all: [{ field: 'actor', op: 'neq', value: 'b' }] }] }] } },
    ])
  })

  it('tira con un id que no existe, un parámetro sin default o un ciclo', () => {
    expect(() => resolveSavedRefs([{ ref: 'nada' }], [], 'b')).toThrow('"nada"')
    expect(() => resolveSavedRefs([{ ref: 'pide' }], [PIDE], 'b')).toThrow('por ref no se le pasan')
    const a = saved('a', { when: [{ ref: 'b' }] })
    const b = saved('b', { when: [{ ref: 'a' }] })
    expect(() => resolveSavedRefs([{ ref: 'a' }], [a, b], 'b')).toThrow(
      'ciclo de condiciones: a → b → a',
    )
  })

  it('refIssues dice lo que rompería la carga, siguiendo los ref hasta volver a la propia', () => {
    const b = saved('b', { when: [{ ref: 'yo' }] })
    expect(refIssues([{ ref: 'pide' }, { not: { ref: 'nada' } }], [PIDE], 'yo')).toEqual([
      '«PIDE» pide parámetros sin valor por defecto',
      '«nada» no es una condición guardada',
    ])
    expect(refIssues([{ ref: 'b' }], [b], 'yo')).toEqual([
      'se usa a sí misma (por otra condición guardada)',
    ])
    expect(refIssues([{ ref: 'pais' }], [PAIS])).toEqual([])
  })

  it('la prueba en seco evalúa el when con sus ref resueltos', () => {
    const result = dryRun(
      { uses: [], when: [{ ref: 'pais' }] },
      [PAIS],
      [
        { eventId: 'co', recordedAt: '2026-12-01T10:00:00.000Z', payload: { pais: 'CO' } },
        { eventId: 'mx', recordedAt: '2026-12-01T10:00:00.000Z', payload: { pais: 'MX' } },
      ],
    )
    expect(result.verdicts.map((v) => v.passes)).toEqual([true, false])
    expect(dryRun({ uses: [], when: [{ ref: 'pide' }] }, [PIDE], []).error).toContain('por ref')
  })
})
