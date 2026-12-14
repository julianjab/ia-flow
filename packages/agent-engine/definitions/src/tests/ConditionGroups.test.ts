import { Condition } from '@ia-flow/agent-engine'
import { describe, expect, it } from 'vitest'
import { DefinitionPipelineSource } from '../DefinitionSource.js'
import { ConditionRows } from '../schema.js'
import { MemorySource, pipelineDoc } from './memory.js'

const row = (field: string) => ({ field, op: 'eq', value: 1 })

describe('ConditionRows: grupos any / all', () => {
  it('acepta grupos anidados, con logic afuera y dentro de all', () => {
    const rows = [
      row('a'),
      { any: [row('b'), { all: [row('c'), { ...row('d'), logic: 'or' }] }], logic: 'or' },
    ]

    expect(ConditionRows.parse(rows)).toEqual(rows)
  })

  it('rechaza un grupo vacío, logic dentro de any y claves de más', () => {
    expect(ConditionRows.safeParse([{ any: [] }]).success).toBe(false)
    expect(ConditionRows.safeParse([{ any: [{ ...row('a'), logic: 'or' }] }]).success).toBe(false)
    expect(ConditionRows.safeParse([{ all: [row('a')], field: 'x' }]).success).toBe(false)
    expect(ConditionRows.safeParse([{ any: [row('a')], all: [row('b')] }]).success).toBe(false)
  })
})

describe('el when del agente y el del paso', () => {
  /** El paso del agente, armado: su `when` es el del agente y el del paso juntos. */
  function stepWhen(agentWhen: unknown[], stepWhenRows: unknown[]) {
    const source = new DefinitionPipelineSource(
      new MemorySource({
        id: 's',
        agents: [
          {
            path: 'mem:agents/dev',
            doc: { id: 'dev', provider: 'fake', prompt: 'p', when: agentWhen } as never,
          },
        ],
        pipelines: [
          pipelineDoc({ id: 'p', on: ['x'], do: [{ agent: 'dev', when: stepWhenRows }] }),
        ],
      }),
      {} as never,
    )
    const [pipeline] = source.list()
    return pipeline?.do[0]?.when ?? []
  }

  it('cada uno entre paréntesis: el «o» del paso no se pliega con el del agente', () => {
    const when = stepWhen([row('a')], [row('b'), { ...row('c'), logic: 'or' }])

    expect(Condition.evaluateAll(when, { a: 0, b: 0, c: 1 })).toBe(false)
    expect(Condition.evaluateAll(when, { a: 1, b: 0, c: 1 })).toBe(true)
  })
})
