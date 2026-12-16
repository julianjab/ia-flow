import { describe, expect, it } from 'vitest'
import { DefinitionPipelineSource } from '../DefinitionSource.js'
import { PipelineDoc } from '../schema.js'
import { MemorySource, pipelineDoc } from './memory.js'

function source(doc: Record<string, unknown>, policies?: Record<string, unknown>) {
  return new DefinitionPipelineSource(
    new MemorySource({
      id: 's',
      agents: [],
      pipelines: [pipelineDoc({ id: 'blocked', on: ['issue.labeled'], ...doc })],
      ...(policies ? { source: { path: 'mem:source', doc: { policies } as never } } : {}),
    }),
    {} as never,
  )
}

describe('una reacción sin pasos (YAML)', () => {
  it('sin do, o con do: [], carga si interrumpe', () => {
    for (const doc of [{ ifRunning: 'interrupt' }, { ifRunning: 'interrupt', do: [] }]) {
      const [pipeline] = source(doc).list()
      expect(pipeline?.do).toEqual([])
      expect(pipeline?.ifRunning).toBe('interrupt')
    }
  })

  it('el interrupt también puede venir de su política', () => {
    const [pipeline] = source({ policy: 'stop' }, { stop: { ifRunning: 'interrupt' } }).list()
    expect(pipeline?.do).toEqual([])
  })

  it('sin pasos y sin interrupt no carga: no haría nada', () => {
    expect(() => source({}).list()).toThrow(/sin pasos sólo sirve para interrumpir/)
    expect(() => source({ ifRunning: 'wait', do: [] }).list()).toThrow(/ifRunning: interrupt/)
  })

  it('el schema acepta el do ausente', () => {
    expect(PipelineDoc.safeParse({ id: 'x', on: ['e'], ifRunning: 'interrupt' }).success).toBe(true)
  })
})
