import type { EventSampleInfo, SavedCondition } from '@ia-flow/shared'
import { describe, expect, it } from 'vitest'
import { DEFAULT_BOT, dryRun } from '../dryRun'

const NOT_ECHO: SavedCondition = {
  id: 'not-echo',
  name: 'No es eco',
  description: 'El evento no lo causó el propio runner.',
  when: [{ field: 'actor', op: 'neq', value: '{{runner.bot}}' }],
  proposed: [],
  params: [],
  caveats: [],
  seeded: true,
}

const sample = (eventId: string, payload: Record<string, unknown>): EventSampleInfo => ({
  eventId,
  recordedAt: '2026-12-01T10:00:00.000Z',
  payload,
})

describe('dryRun', () => {
  const when = [{ field: 'comment.body', op: 'contains' as const, value: '/deploy' }]

  it('una muestra pasa y otra no, con la fila que falla', () => {
    const result = dryRun(
      { uses: [], when },
      [NOT_ECHO],
      [
        sample('a', { actor: 'ana', comment: { body: 'por favor /deploy' } }),
        sample('b', { actor: 'ana', comment: { body: 'lgtm' } }),
      ],
    )
    expect(result.error).toBeUndefined()
    expect(result.verdicts).toEqual([
      { eventId: 'a', recordedAt: '2026-12-01T10:00:00.000Z', passes: true },
      {
        eventId: 'b',
        recordedAt: '2026-12-01T10:00:00.000Z',
        passes: false,
        failing: 'comment.body contains "/deploy" (vino "lgtm")',
      },
    ])
  })

  it('«No es eco» va antes del when y compara el actor con el login del runner', () => {
    const result = dryRun(
      { uses: ['not-echo'], when },
      [NOT_ECHO],
      [
        sample('eco', { actor: DEFAULT_BOT, comment: { body: '/deploy' } }),
        sample('humano', { actor: 'ana', comment: { body: '/deploy' } }),
      ],
    )
    expect(result.verdicts.map((v) => [v.eventId, v.passes])).toEqual([
      ['eco', false],
      ['humano', true],
    ])
    expect(result.verdicts[0]?.failing).toBe(`actor neq "${DEFAULT_BOT}" (vino "${DEFAULT_BOT}")`)
  })

  it('el login del runner se puede pasar', () => {
    const result = dryRun(
      { uses: ['not-echo'], when: [] },
      [NOT_ECHO],
      [sample('x', { actor: 'otro[bot]' })],
      'otro[bot]',
    )
    expect(result.verdicts[0]?.passes).toBe(false)
  })

  it('sin condiciones pasa todo', () => {
    const result = dryRun({ uses: [], when: [] }, [], [sample('x', {})])
    expect(result.verdicts[0]?.passes).toBe(true)
  })

  it('un uses que no existe o una regex inválida se dice en vez de evaluar', () => {
    expect(dryRun({ uses: ['nada'], when: [] }, [NOT_ECHO], []).error).toContain('"nada"')
    expect(
      dryRun({ uses: [], when: [{ field: 'x', op: 'matches', value: '(' }] }, [], []).error,
    ).toContain('regex inválida')
  })

  describe('condiciones con parámetros', () => {
    const PAIS: SavedCondition = {
      id: 'pais-en',
      name: 'País en la lista',
      description: '',
      when: [{ field: 'pais', op: 'in', value: '{{params.paises}}' }],
      params: [{ name: 'paises', label: 'Países', type: 'list', default: ['CO'] }],
      proposed: [],
      caveats: [],
      seeded: false,
    }
    const run = (uses: Parameters<typeof dryRun>[0]['uses']) =>
      dryRun({ uses, when: [] }, [PAIS], [sample('a', { pais: 'MX' }), sample('b', { pais: 'CO' })])

    it('lo de la pipeline manda sobre el default', () => {
      const result = run([{ id: 'pais-en', with: { paises: ['MX'] } }])
      expect(result.verdicts.map((v) => v.passes)).toEqual([true, false])
    })

    it('sin valor en la pipeline, rige el default', () => {
      expect(run(['pais-en']).verdicts.map((v) => v.passes)).toEqual([false, true])
    })

    it('un parámetro sin valor ni default es un error con su etiqueta', () => {
      const bare = { ...PAIS, params: [{ name: 'paises', label: 'Países', type: 'list' as const }] }
      const result = dryRun({ uses: ['pais-en'], when: [] }, [bare], [sample('a', { pais: 'MX' })])
      expect(result.error).toBe('"País en la lista" necesita un valor para "Países"')
    })
  })
})
