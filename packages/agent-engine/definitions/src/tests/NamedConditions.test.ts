import { Condition } from '@ia-flow/agent-engine'
import { describe, expect, it } from 'vitest'
import { DefinitionPipelineSource } from '../DefinitionSource.js'
import { ConditionRows, ConditionsDoc } from '../schema.js'
import { MemorySource, pipelineDoc } from './memory.js'

const epic = { field: 'item.type', op: 'eq', value: 'functional' }
const blocked = { field: 'item.labels', op: 'contains', value: 'blocked' }

/** Las pipelines de una fuente con esas condiciones en `source` y en un archivo aparte. */
function build(pipelines: Record<string, unknown>[], conditions: Record<string, unknown> = {}) {
  return new DefinitionPipelineSource(
    new MemorySource({
      id: 's',
      source: { path: 'mem:source', doc: { conditions: { epic } } as never },
      conditions: [{ path: 'mem:conditions/task', doc: { conditions } as never }],
      agents: [],
      pipelines: pipelines.map((doc) => pipelineDoc(doc)),
    }),
    { functions: { noop: () => undefined } } as never,
  ).list()
}

const action = { function: 'noop' }

describe('condiciones con nombre', () => {
  it('el schema acepta ref y not, y una condición con description y on', () => {
    expect(ConditionRows.safeParse([{ ref: 'epic' }, { not: { ref: 'epic' } }]).success).toBe(true)
    expect(ConditionRows.safeParse([{ ref: 'Epic' }]).success).toBe(false)
    expect(ConditionRows.safeParse([{ not: { ...epic, logic: 'or' } }]).success).toBe(false)
    expect(
      ConditionsDoc.safeParse({
        conditions: { human: { description: 'x', on: ['issue_comment'], all: [epic] } },
      }).success,
    ).toBe(true)
    expect(ConditionsDoc.safeParse({ conditions: { x: { ...epic, logic: 'or' } } }).success).toBe(
      false,
    )
  })

  it('el when de una pipeline resuelve refs de source y de los archivos, con not', () => {
    const [pipeline] = build(
      [{ id: 'p', on: ['x'], when: [{ ref: 'technical' }, { ref: 'active' }], do: [action] }],
      { technical: { not: { ref: 'epic' } }, active: { not: blocked } },
    )
    const matches = (item: unknown) =>
      pipeline?.matches({ type: 'x', payload: { item } } as never) ?? false

    expect(matches({ type: 'technical', labels: [] })).toBe(true)
    expect(matches({ type: 'functional', labels: [] })).toBe(false)
    expect(matches({ type: 'x', labels: ['blocked'] })).toBe(false)
  })

  it('resuelve también el when de un paso', () => {
    const [pipeline] = build([{ id: 'p', on: ['x'], do: [{ ...action, when: [{ ref: 'epic' }] }] }])

    expect(pipeline?.do[0]?.when?.map((c) => c.toRow())).toEqual([{ ...epic, logic: 'and' }])
  })

  it('un ref que no existe rompe la carga diciendo dónde y qué hay', () => {
    expect(() => build([{ id: 'p', on: ['x'], when: [{ ref: 'nope' }], do: [action] }])).toThrow(
      'mem:pipelines/p: condición "nope": no existe — hay: epic',
    )
  })

  it('un id repetido entre source y un archivo rompe la carga', () => {
    expect(() => build([], { epic })).toThrow(
      'mem:conditions/task: la condición "epic" ya está definida en mem:source',
    )
  })

  it('un ref roto dentro del catálogo rompe aunque nadie lo use', () => {
    expect(() => build([], { a: { ref: 'b' } })).toThrow(/condición "b": no existe/)
  })

  it('una condición con on sólo vale en un when que escucha esos eventos', () => {
    const human = { on: ['issue_comment'], field: 'author', op: 'neq', value: 'bot' }
    const pipeline = (on: string[]) => ({ id: 'p', on, when: [{ ref: 'human' }], do: [action] })

    expect(build([pipeline(['issue_comment'])], { human })).toHaveLength(1)
    expect(() => build([pipeline(['issue_comment', 'issues'])], { human })).toThrow(
      'vale sobre issue_comment, no sobre issues',
    )
  })
})
