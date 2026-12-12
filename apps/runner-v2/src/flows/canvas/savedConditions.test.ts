import { describe, expect, it } from 'bun:test'
import type { CanvasPipeline, SavedCondition } from '@ia-flow/shared'
import { canvasPipelineDoc } from './canvasDocs.js'
import {
  conditionProblems,
  expandUses,
  mergeConditions,
  NOT_ECHO,
  SEEDED_CONDITIONS,
  usedBy,
} from './savedConditions.js'

/** «País en…»: una condición con un parámetro lista, con valor por defecto. */
const PAIS_EN: SavedCondition = {
  id: 'pais-en',
  name: 'País en',
  description: '',
  when: [{ field: 'pais', op: 'in', value: '{{params.paises}}' }],
  params: [{ name: 'paises', label: 'Países', type: 'list', default: ['CO'] }],
  proposed: [],
  caveats: [],
  seeded: false,
}

const context = { runner: { bot: 'ia-flow[bot]' } }

describe('expandUses', () => {
  it('«No es eco» se expande con el login del runner: actor ≠ bot O edad > 30, en un grupo', () => {
    expect(expandUses(['not-echo'], SEEDED_CONDITIONS, context)).toEqual([
      {
        any: [
          { field: 'actor', op: 'neq', value: 'ia-flow[bot]' },
          { field: 'edad_escritura_runner', op: 'gt', value: 30 },
        ],
      },
    ])
  })

  it('«No es eco» avisa su límite conocido: lo escrito con gh en bash', () => {
    expect(NOT_ECHO.caveats.join(' ')).toContain('gh en bash')
    expect(NOT_ECHO.proposed).toEqual([])
  })

  it('sin usos, nada', () => {
    expect(expandUses([], SEEDED_CONDITIONS, context)).toEqual([])
  })

  it('un id que no es una condición guardada rompe, diciendo cuál', () => {
    expect(() => expandUses(['otra'], SEEDED_CONDITIONS, context)).toThrow('usa "otra"')
  })

  it('sin el login del runner, «No es eco» no se puede armar', () => {
    expect(() => expandUses(['not-echo'], [NOT_ECHO], { runner: {} })).toThrow('{{runner.bot}}')
  })
})

describe('condiciones con parámetros', () => {
  const conditions = [...SEEDED_CONDITIONS, PAIS_EN]

  it('una lista se expande entera: «país ∈ [CO, MX]»', () => {
    const use = { id: 'pais-en', with: { paises: ['CO', 'MX'] } }
    expect(expandUses([use], conditions, context)).toEqual([
      { field: 'pais', op: 'in', value: ['CO', 'MX'] },
    ])
  })

  it('sin valor en la pipeline, el de por defecto; usada por id, también', () => {
    expect(expandUses(['pais-en'], conditions, context)).toEqual([
      { field: 'pais', op: 'in', value: ['CO'] },
    ])
  })

  it('un parámetro sin valor ni default rompe la carga, diciendo cuál', () => {
    const sin = { ...PAIS_EN, params: [{ name: 'paises', label: 'Países', type: 'list' as const }] }
    expect(() => expandUses(['pais-en'], [sin], context)).toThrow(
      '«País en» necesita un valor para «Países»',
    )
  })

  it('un valor vacío (texto o lista vacíos) no cuenta: va el de por defecto, o rompe si no hay', () => {
    expect(expandUses([{ id: 'pais-en', with: { paises: [] } }], conditions, context)).toEqual([
      { field: 'pais', op: 'in', value: ['CO'] },
    ])
    const sin = { ...PAIS_EN, params: [{ name: 'paises', label: 'Países', type: 'list' as const }] }
    expect(() => expandUses([{ id: 'pais-en', with: { paises: '' } }], [sin], context)).toThrow(
      'necesita un valor',
    )
  })

  it('lo editado de una sembrada va encima (sigue sembrada); las propias, después', () => {
    const merged = mergeConditions(SEEDED_CONDITIONS, [
      { ...NOT_ECHO, description: 'editada', params: [] },
      {
        id: 'pais-en',
        name: 'País en',
        description: '',
        when: PAIS_EN.when,
        params: PAIS_EN.params,
      },
    ])
    expect(merged.map((c) => [c.id, c.seeded])).toEqual([
      ['not-echo', true],
      ['pais-en', false],
    ])
    expect(merged[0]?.description).toBe('editada')
    expect(merged[0]?.caveats).toEqual(NOT_ECHO.caveats)
  })

  it('un {{params.x}} que no declara, o dos con el mismo nombre, son problemas', () => {
    const base = { id: 'x', name: 'X', description: '', when: PAIS_EN.when }
    expect(conditionProblems({ ...base, params: PAIS_EN.params })).toEqual([])
    expect(conditionProblems({ ...base, params: [] })).toEqual([
      'usa {{params.paises}}, que no declara',
    ])
    expect(conditionProblems({ ...base, params: [...PAIS_EN.params, ...PAIS_EN.params] })).toEqual([
      'dos parámetros con el mismo nombre',
    ])
  })

  it('se usa en: las pipelines que la usan, por id o con parámetros', () => {
    const pipeline = (id: string, uses: CanvasPipeline['uses']) =>
      ({ id, name: id.toUpperCase(), uses }) as CanvasPipeline
    expect(
      usedBy('pais-en', [
        pipeline('a', ['pais-en']),
        pipeline('b', [{ id: 'pais-en', with: { paises: ['MX'] } }]),
        pipeline('c', ['not-echo']),
      ]),
    ).toEqual([
      { id: 'a', name: 'A' },
      { id: 'b', name: 'B' },
    ])
  })
})

describe('canvasPipelineDoc', () => {
  it('lo que usa va antes de su when; cada paso es una acción o un emit', () => {
    const doc = canvasPipelineDoc(
      {
        id: 'p1',
        name: 'ping',
        on: 'github.issue_comment',
        inputs: {},
        uses: ['not-echo'],
        when: [{ field: 'comment.body', op: 'contains', value: '/ping' }],
        steps: [
          { kind: 'action', action: 'comment', with: { body: 'pong' } },
          { kind: 'emit', type: 'acme.pinged' },
        ],
        on_error: [],
        emits: [],
        enabled: true,
        created_at: '',
        updated_at: '',
      },
      SEEDED_CONDITIONS,
      context,
    )

    expect(doc).toEqual({
      id: 'canvas-p1',
      name: 'ping',
      on: ['github.issue_comment'],
      enabled: true,
      when: [
        {
          any: [
            { field: 'actor', op: 'neq', value: 'ia-flow[bot]' },
            { field: 'edad_escritura_runner', op: 'gt', value: 30 },
          ],
        },
        { field: 'comment.body', op: 'contains', value: '/ping' },
      ],
      do: [{ action: 'comment', with: { body: 'pong' } }, { emit: 'acme.pinged' }],
    })
  })
})
