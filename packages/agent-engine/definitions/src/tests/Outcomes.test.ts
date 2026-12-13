import { END, type Pipeline } from '@ia-flow/agent-engine'
import { describe, expect, it } from 'vitest'
import { DefinitionPipelineSource } from '../DefinitionSource.js'
import { PipelineDoc } from '../schema.js'
import { MemorySource, pipelineDoc } from './memory.js'

const agentDoc = (id: string, routes?: Record<string, object>) => ({
  path: `mem:agents/${id}`,
  doc: { id, provider: 'fake', prompt: 'p', ...(routes ? { routes } : {}) } as never,
})

const agents = [
  agentDoc('reviewer', { approved: {}, back_to_build: {} }),
  agentDoc('e2e', { approved: {}, broken: {} }),
  agentDoc('plain'),
]

function load(pipeline: Record<string, unknown>): Pipeline {
  const [built] = new DefinitionPipelineSource(
    new MemorySource({ id: 's', agents, pipelines: [pipelineDoc(pipeline)] }),
    { functions: { ship: () => undefined, notify: () => undefined } },
  ).list()
  return built as Pipeline
}

const targetsOf = (pipeline: Pipeline, agent: string) =>
  Object.fromEntries(
    pipeline
      .routesOf(agent)
      .exits.map((exit) => [exit.name, { to: exit.targets.map((t) => t.id), origin: exit.origin }]),
  )

describe('outcomes de una pipeline', () => {
  it('<agente>.<salida> y <salida> a secas se compilan al override de routes de siempre', () => {
    const pipeline = load({
      id: 'review',
      on: ['review'],
      do: [{ agent: 'reviewer' }, { agent: 'plain' }],
      outcomes: {
        'reviewer.approved': [
          { function: 'ship', id: 'ship' },
          { function: 'notify', id: 'notify' },
        ],
        back_to_build: 'end',
        done: { function: 'notify', id: 'after-plain' },
      },
    })
    expect(targetsOf(pipeline, 'reviewer')).toEqual({
      approved: { to: ['ship', 'notify'], origin: 'step' },
      back_to_build: { to: [], origin: 'step' },
    })
    expect(
      pipeline.routesOf('reviewer').exits.find((e) => e.name === 'back_to_build'),
    ).toMatchObject({ targets: [] })
    expect(targetsOf(pipeline, 'plain')).toEqual({
      done: { to: ['after-plain'], origin: 'step' },
    })
    expect(END).toBeDefined()
  })

  it('convive con routes en otras salidas, pero la misma salida en los dos no carga', () => {
    const both = load({
      id: 'mixed',
      on: ['e'],
      do: [{ agent: 'reviewer' }],
      routes: { reviewer: { routes: { approved: { to: { function: 'ship', id: 'ship' } } } } },
      outcomes: { back_to_build: 'end' },
    })
    expect(targetsOf(both, 'reviewer')).toEqual({
      approved: { to: ['ship'], origin: 'step' },
      back_to_build: { to: [], origin: 'step' },
    })
    expect(() =>
      load({
        id: 'twice',
        on: ['e'],
        do: [{ agent: 'reviewer' }],
        routes: { reviewer: { routes: { approved: null } } },
        outcomes: { 'reviewer.approved': 'end' },
      }),
    ).toThrow(
      /mem:pipelines\/twice: outcomes\.reviewer\.approved: la salida "approved" de "reviewer" ya está en routes\.reviewer\.routes\.approved/,
    )
  })

  it('una salida ambigua, una que nadie declara o un paso que no está no cargan, y dicen qué hay', () => {
    const base = { on: ['e'], do: [{ agent: 'reviewer' }, { agent: 'e2e' }] }
    expect(() => load({ ...base, id: 'amb', outcomes: { approved: 'end' } })).toThrow(
      /outcomes\.approved: la salida "approved" la declaran reviewer y e2e — nombrala como <paso>\.approved/,
    )
    expect(() => load({ ...base, id: 'none', outcomes: { shipped: 'end' } })).toThrow(
      /ningún paso del do declara la salida "shipped" — hay: reviewer, e2e/,
    )
    expect(() => load({ ...base, id: 'typo', outcomes: { 'reviewer.aproved': 'end' } })).toThrow(
      /"reviewer" no declara la salida "aproved" — declara: approved, back_to_build/,
    )
    expect(() => load({ ...base, id: 'who', outcomes: { 'nobody.approved': 'end' } })).toThrow(
      /no hay un paso "nobody" con salidas en el do — hay: reviewer, e2e/,
    )
  })

  it('el schema: pasos, lista o end; nada más', () => {
    const base = { id: 'p', on: ['a'], do: [{ emit: 'b' }] }
    expect(PipelineDoc.safeParse({ ...base, outcomes: { done: 'end' } }).success).toBe(true)
    expect(
      PipelineDoc.safeParse({ ...base, outcomes: { done: [{ emit: 'x' }, 'end'] } }).success,
    ).toBe(true)
    expect(PipelineDoc.safeParse({ ...base, outcomes: { done: 'nope' } }).success).toBe(false)
    expect(PipelineDoc.safeParse({ ...base, outcomes: { '': 'end' } }).success).toBe(false)
  })
})
