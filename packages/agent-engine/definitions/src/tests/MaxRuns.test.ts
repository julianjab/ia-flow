import { createEvent } from '@ia-flow/agent-engine'
import { describe, expect, it } from 'vitest'
import { DefinitionPipelineSource } from '../DefinitionSource.js'
import { MemorySource, pipelineDoc } from './memory.js'

const agents = [
  {
    path: 'mem:agents/implementer',
    doc: { id: 'implementer', provider: 'fake', prompt: 'p' } as never,
  },
]

function source(maxRuns: Record<string, unknown> | Record<string, unknown>[]) {
  return new DefinitionPipelineSource(
    new MemorySource({
      id: 's',
      agents,
      pipelines: [
        pipelineDoc({ id: 'ci-red', on: ['check_suite'], do: [{ agent: 'implementer' }], maxRuns }),
      ],
    }),
    { functions: { notice: () => undefined } } as never,
  )
}

describe('maxRuns (YAML)', () => {
  it('arma el tope: contador, filtros, ventana y onExhausted', () => {
    const [pipeline] = source({
      max: 2,
      counter: 'ci-red',
      counts: [
        { on: ['check_suite'], when: [{ field: 'conclusion', op: 'eq', value: 'failure' }] },
      ],
      resetOn: [{ on: ['issue_comment'] }],
      window: '24h',
      onExhausted: [{ function: 'notice' }],
    }).list()
    const budget = pipeline?.maxRuns
    expect(budget?.max).toBe(2)
    expect(budget?.counter).toBe('ci-red')
    expect(budget?.windowMs).toBe(24 * 3_600_000)
    expect(budget?.onExhausted).toHaveLength(1)
    expect(budget?.counts(createEvent('check_suite', { conclusion: 'failure' }))).toBe(true)
    expect(budget?.counts(createEvent('check_suite', { conclusion: 'success' }))).toBe(false)
    expect(budget?.resets(createEvent('issue_comment', {}))).toBe(true)
  })

  it('sin `counter`, usa el id de la pipeline', () => {
    const [pipeline] = source({ max: 1, onExhausted: [{ function: 'notice' }] }).list()
    expect(pipeline?.maxRuns?.counter).toBe('ci-red')
  })

  it('onExhausted con un agente no carga', () => {
    expect(() => source({ max: 1, onExhausted: [{ agent: 'implementer' }] })).toThrow(
      /sólo lleva acciones/,
    )
  })

  it('sin onExhausted carga: el tope lo atiende un flujo sobre pipeline.<id>.exhausted', () => {
    const [pipeline] = source({ max: 1 }).list()
    expect(pipeline?.maxRuns?.onExhausted).toEqual([])
  })
})

describe('maxRuns como lista (YAML)', () => {
  it('arma un tope por entrada, cada uno con su contador y sus filtros', () => {
    const [pipeline] = source([
      {
        max: 3,
        counter: 'review-loop',
        counts: [{ on: ['check_suite'], when: [{ field: 'reason', op: 'eq', value: 'reentry' }] }],
      },
      { max: 2, counter: 'ci-red', counts: [{ on: ['check_suite'] }] },
    ]).list()
    expect(pipeline?.budgets.map((budget) => [budget.counter, budget.max])).toEqual([
      ['review-loop', 3],
      ['ci-red', 2],
    ])
    expect(pipeline?.budgets[0]?.counts(createEvent('check_suite', { reason: 'ci_red' }))).toBe(
      false,
    )
  })

  it('onExhausted con un agente en cualquier entrada no carga', () => {
    expect(() =>
      source([
        { max: 1, counter: 'a' },
        { max: 1, counter: 'b', onExhausted: [{ agent: 'implementer' }] },
      ]).list(),
    ).toThrow(/sólo lleva acciones/)
  })

  it('dos entradas sin counter no cargan: compartirían el contador', () => {
    expect(() => source([{ max: 1 }, { max: 2 }]).list()).toThrow(/dos maxRuns con el contador/)
  })
})
