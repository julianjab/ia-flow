import { createEvent } from '@ia-flow/agent-engine'
import { describe, expect, it } from 'vitest'
import { DefinitionPipelineSource } from '../DefinitionSource.js'
import { PipelineDoc } from '../schema.js'
import { MemorySource, pipelineDoc } from './memory.js'

const agents = [
  {
    path: 'mem:agents/implementer',
    doc: { id: 'implementer', provider: 'fake', prompt: 'p' } as never,
  },
]

function source(extra: Record<string, unknown>) {
  return new DefinitionPipelineSource(
    new MemorySource({
      id: 's',
      agents,
      pipelines: [
        pipelineDoc({
          id: 'build-reentry',
          on: ['status_changed'],
          do: [{ agent: 'implementer' }],
          ...extra,
        }),
      ],
    }),
    {} as never,
  )
}

describe('supersedes (YAML)', () => {
  it('pasa las pipelines que deja sin efecto', () => {
    const [pipeline] = source({ supersedes: ['pr-conflict'] }).list()
    expect(pipeline?.supersedes).toEqual(['pr-conflict'])
  })

  it('sin `supersedes`, ninguna', () => {
    const [pipeline] = source({}).list()
    expect(pipeline?.supersedes).toEqual([])
  })

  it('el schema rechaza una lista vacía: no deja nada sin efecto', () => {
    const doc = { id: 'x', on: ['e'], do: [{ agent: 'implementer' }] }
    expect(PipelineDoc.safeParse({ ...doc, supersedes: [] }).success).toBe(false)
    expect(PipelineDoc.safeParse({ ...doc, supersedes: ['pr-conflict'] }).success).toBe(true)
  })
})

describe('supersedes e ifQueued por filtro (YAML)', () => {
  const conflict = { on: ['status_changed'], when: [{ field: 'reason', op: 'eq', value: 'x' }] }

  it('supersedes mezcla ids y filtros: un filtro deja sin efecto por el evento de la otra corrida', () => {
    const [pipeline] = source({ supersedes: ['pr-conflict', conflict] }).list()
    const [id, filter] = pipeline?.supersedes ?? []
    expect(id).toBe('pr-conflict')
    expect(
      typeof filter === 'object' && filter.matches(createEvent('status_changed', { reason: 'x' })),
    ).toBe(true)
    expect(
      typeof filter === 'object' && filter.matches(createEvent('status_changed', { reason: 'y' })),
    ).toBe(false)
  })

  it('ifQueued como lista: el modo y el carril de la primera regla que pasa', () => {
    const [pipeline] = source({
      ifQueued: [
        { ...conflict, mode: 'keep' },
        { on: ['status_changed'], mode: 'merge' },
      ],
    }).list()
    expect(pipeline?.queueFor(createEvent('status_changed', { reason: 'x' }))).toEqual({
      ifQueued: 'keep',
      queue: 'build-reentry#0',
    })
    expect(pipeline?.queueFor(createEvent('status_changed', {}))).toEqual({
      ifQueued: 'merge',
      queue: 'build-reentry#1',
    })
  })

  it('un modo suelto sigue igual: el carril es la pipeline', () => {
    const [pipeline] = source({ ifQueued: 'keep' }).list()
    expect(pipeline?.queueFor(createEvent('status_changed', {}))).toEqual({ ifQueued: 'keep' })
  })

  it('el schema rechaza una regla sin modo', () => {
    const doc = { id: 'x', on: ['e'], do: [{ agent: 'implementer' }] }
    expect(PipelineDoc.safeParse({ ...doc, ifQueued: [{ on: ['e'] }] }).success).toBe(false)
  })
})

describe('ifInjected (YAML)', () => {
  it('pasa a la pipeline; sin él, run', () => {
    expect(source({ ifInjected: 'skip' }).list()[0]?.ifInjected).toBe('skip')
    expect(source({}).list()[0]?.ifInjected).toBe('run')
  })

  it('el schema sólo acepta run o skip', () => {
    const doc = { id: 'x', on: ['e'], do: [{ agent: 'implementer' }] }
    expect(PipelineDoc.safeParse({ ...doc, ifInjected: 'wait' }).success).toBe(false)
  })
})
