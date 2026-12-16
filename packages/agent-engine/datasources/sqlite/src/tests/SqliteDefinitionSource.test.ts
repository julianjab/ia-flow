import { createEvent, Engine, EventBus } from '@ia-flow/agent-engine'
import { pipelineSourceContract } from '@ia-flow/agent-engine/testing'
import {
  type Catalogs,
  DefinitionPipelineSource,
  type PipelineDoc,
} from '@ia-flow/agent-engine-definitions'
import { describe, expect, it } from 'vitest'
import { openNodeSqlite } from '../node.js'
import type { DefinitionDocs } from '../SqliteDefinitionSource.js'
import {
  definitionDocsOf,
  RevConflictError,
  SqliteDefinitionSource,
} from '../SqliteDefinitionSource.js'

const store = () => new SqliteDefinitionSource(openNodeSqlite(':memory:'))

function catalogs(ran: string[]): Catalogs {
  return {
    functions: {
      record: (ctx) => ran.push(`${ctx.pipelineId}:${ctx.event.type}`),
    },
  }
}

const pipeline = (id: string, on: string, fn = 'record'): PipelineDoc => ({
  id,
  on: [on],
  do: [{ function: fn }],
})

/** Una fuente chica: sus defaults, un evento propio y dos pipelines. */
const DOCS: DefinitionDocs = {
  source: { id: 'ignored', vars: { team: 'x' } },
  pipelines: [pipeline('build', 'build'), pipeline('review', 'review')],
  events: [{ id: 'build', fields: { issue: 'number' } }],
}

pipelineSourceContract('SqliteDefinitionSource + DefinitionPipelineSource', () => {
  const definitions = store()
  definitions.replaceAll('app-1', DOCS)
  return {
    source: new DefinitionPipelineSource(definitions.source('app-1'), catalogs([])),
    matching: createEvent('build', { issue: 7 }),
    expected: ['build'],
    nonMatching: createEvent('nobody-listens', {}),
  }
})

describe('SqliteDefinitionSource', () => {
  it('reads back what was written, in order, located by source/kind/id', () => {
    const definitions = store()
    expect(definitions.replaceAll('app-1', DOCS)).toBe(1)

    const docs = definitions.source('app-1').read()
    expect(docs.id).toBe('app-1')
    expect(docs.source).toEqual({ path: 'sqlite:app-1/source/source', doc: DOCS.source })
    expect(docs.pipelines).toEqual([
      { path: 'sqlite:app-1/pipeline/build', doc: DOCS.pipelines?.[0] },
      { path: 'sqlite:app-1/pipeline/review', doc: DOCS.pipelines?.[1] },
    ])
    expect(docs.events?.map((event) => event.doc)).toEqual(DOCS.events)
    expect(docs.agents).toEqual([])
  })

  it('an empty source reads as empty at rev 0', () => {
    const source = store().source('nothing')
    expect(source.version()).toBe('0')
    expect(source.read()).toEqual({
      id: 'nothing',
      source: { path: 'sqlite:nothing/source/source', doc: {} },
      agents: [],
      pipelines: [],
    })
  })

  it('drives an Engine like any other source', async () => {
    const ran: string[] = []
    const definitions = store()
    definitions.replaceAll('app-1', DOCS)
    const engine = new Engine({
      bus: new EventBus(),
      pipelines: new DefinitionPipelineSource(definitions.source('app-1'), catalogs(ran)),
    })
    await engine.dispatch(createEvent('review', {}))
    expect(ran).toEqual(['review:review'])
  })

  it('a write bumps the rev and the pipeline source reloads without restarting', () => {
    const definitions = store()
    definitions.replaceAll('app-1', DOCS)
    const source = new DefinitionPipelineSource(definitions.source('app-1'), catalogs([]))
    expect(source.list().map((p) => p.id)).toEqual(['build', 'review'])

    expect(definitions.put('app-1', 'pipeline', pipeline('deploy', 'deploy'))).toBe(2)
    expect(source.list().map((p) => p.id)).toEqual(['build', 'review', 'deploy'])

    expect(definitions.remove('app-1', 'pipeline', 'build')).toBe(3)
    expect(source.list().map((p) => p.id)).toEqual(['review', 'deploy'])
  })

  it('replacing a document keeps its place', () => {
    const definitions = store()
    definitions.replaceAll('app-1', DOCS)
    definitions.put('app-1', 'pipeline', { ...pipeline('build', 'build'), name: 'Construir' })
    const pipelines = definitions.source('app-1').read().pipelines
    expect(pipelines.map((p) => [p.doc.id, p.doc.name])).toEqual([
      ['build', 'Construir'],
      ['review', undefined],
    ])
  })

  it('a stale ifRev is a conflict and writes nothing', () => {
    const definitions = store()
    definitions.replaceAll('app-1', DOCS)
    definitions.put('app-1', 'pipeline', pipeline('deploy', 'deploy'), { ifRev: 1 })

    expect(() =>
      definitions.put('app-1', 'pipeline', pipeline('late', 'late'), { ifRev: 1 }),
    ).toThrow(RevConflictError)
    expect(() => definitions.remove('app-1', 'pipeline', 'build', { ifRev: 1 })).toThrow(
      RevConflictError,
    )
    expect(() => definitions.replaceAll('app-1', {}, { ifRev: 0 })).toThrow(RevConflictError)

    expect(definitions.rev('app-1')).toBe(2)
    expect(
      definitions
        .source('app-1')
        .read()
        .pipelines.map((p) => p.doc.id),
    ).toEqual(['build', 'review', 'deploy'])
  })

  it('an invalid document is not written', () => {
    const definitions = store()
    definitions.replaceAll('app-1', DOCS)
    expect(() => definitions.put('app-1', 'pipeline', { id: 'broken', on: [] })).toThrow(/inválido/)
    expect(() =>
      definitions.replaceAll('app-1', { pipelines: [{ id: 'x' } as PipelineDoc] }),
    ).toThrow(/sqlite:app-1\/pipeline\/x: inválido/)
    expect(definitions.rev('app-1')).toBe(1)
    expect(definitions.source('app-1').read().pipelines).toHaveLength(2)
  })

  it('removing what is not there does not bump the rev', () => {
    const definitions = store()
    definitions.replaceAll('app-1', DOCS)
    expect(definitions.remove('app-1', 'agent', 'nobody')).toBe(1)
  })

  it('keeps sources apart', () => {
    const definitions = store()
    definitions.replaceAll('app-1', DOCS)
    definitions.put('app-2', 'pipeline', pipeline('solo', 'solo'))

    expect(definitions.sources()).toEqual(['app-1', 'app-2'])
    expect(definitions.rev('app-2')).toBe(1)
    expect(
      definitions
        .source('app-2')
        .read()
        .pipelines.map((p) => p.doc.id),
    ).toEqual(['solo'])
    expect(definitions.source('app-1').read().pipelines).toHaveLength(2)
  })
})

describe('SqliteDefinitionSource: named conditions and policies, one per row (T186)', () => {
  const epic = {
    id: 'epic',
    field: 'item.type',
    op: 'eq',
    value: 'functional',
    description: 'Una épica',
  } as const
  const calm = {
    id: 'calm',
    description: 'Sin pisar',
    ifRunning: 'wait',
    ifQueued: 'keep',
  } as const
  /** Una pipeline que nombra a las dos. */
  const uses = (): PipelineDoc => ({
    id: 'refine',
    on: ['issue.status_changed'],
    when: [{ not: { ref: 'epic' } }],
    policy: 'calm',
    do: [{ function: 'record' }],
  })

  it('saves them, reads each back as its own file, and the source builds with them', () => {
    const definitions = store()
    definitions.put('app-1', 'condition', epic)
    definitions.put('app-1', 'policy', calm)
    const rev = definitions.put('app-1', 'pipeline', uses())
    expect(rev).toBe(3)

    const docs = definitions.source('app-1').read()
    const { id: _c, ...epicNode } = epic
    const { id: _p, ...calmNode } = calm
    expect(docs.conditions).toEqual([
      { path: 'sqlite:app-1/condition/epic', doc: { conditions: { epic: epicNode } } },
    ])
    expect(docs.policies).toEqual([
      { path: 'sqlite:app-1/policy/calm', doc: { policies: { calm: calmNode } } },
    ])

    const [built] = new DefinitionPipelineSource(definitions.source('app-1'), catalogs([])).list()
    expect(built?.id).toBe('refine')
    expect(built?.ifRunning).toBe('wait')
    expect(built?.ifQueued).toBe('keep')
  })

  it('validates each one on write, saying which block of which source', () => {
    const definitions = store()
    expect(() => definitions.put('app-1', 'condition', { ...epic, op: 'like' })).toThrow(
      'sqlite:app-1/condition/epic: inválido',
    )
    expect(() => definitions.put('app-1', 'condition', { field: 'x', op: 'eq', value: 1 })).toThrow(
      'sqlite:app-1/condition/?: inválido',
    )
    expect(() => definitions.put('app-1', 'policy', { ...calm, ifRunning: 'sometimes' })).toThrow(
      'sqlite:app-1/policy/calm: inválido',
    )
    expect(definitions.rev('app-1')).toBe(0)
  })

  it('a policy named twice (in source and in its own row) does not build, and says where', () => {
    const definitions = store()
    definitions.replaceAll('app-1', {
      source: { policies: { calm: { ifRunning: 'skip' } } },
      policies: [calm],
      pipelines: [{ ...uses(), when: [] }],
    })
    expect(() => new DefinitionPipelineSource(definitions.source('app-1'), catalogs([]))).toThrow(
      'sqlite:app-1/policy/calm: la política "calm" ya está definida en sqlite:app-1/source/source',
    )
  })

  it('removing one bumps the rev, and a flow that still names it stops building', () => {
    const definitions = store()
    definitions.replaceAll('app-1', { conditions: [epic], policies: [calm], pipelines: [uses()] })
    const rev = definitions.remove('app-1', 'condition', 'epic')
    expect(rev).toBe(2)
    expect(definitions.source('app-1').read().conditions).toBeUndefined()
    expect(() => new DefinitionPipelineSource(definitions.source('app-1'), catalogs([]))).toThrow(
      /epic/,
    )
  })

  it('definitionDocsOf splits the files of a source (YAML) into one doc per id, and back', () => {
    const definitions = store()
    definitions.replaceAll(
      'app-1',
      definitionDocsOf({
        id: 'yaml',
        source: { path: 'source.yaml', doc: {} },
        agents: [],
        pipelines: [{ path: 'p.yaml', doc: uses() }],
        conditions: [
          {
            path: 'conditions/task.yaml',
            doc: { conditions: { epic: { field: 'item.type', op: 'eq', value: 'functional' } } },
          },
        ],
        policies: [{ path: 'policies.yaml', doc: { policies: { calm: { ifRunning: 'wait' } } } }],
      }),
    )
    const docs = definitions.source('app-1').read()
    expect(docs.conditions?.map(({ path }) => path)).toEqual(['sqlite:app-1/condition/epic'])
    expect(docs.policies?.map(({ path }) => path)).toEqual(['sqlite:app-1/policy/calm'])
    expect(
      new DefinitionPipelineSource(definitions.source('app-1'), catalogs([])).list(),
    ).toHaveLength(1)
  })
})

describe('SqliteDefinitionSource: saved steps, one per row (T254)', () => {
  const ask = {
    id: 'ask-owner',
    name: 'Pedir decisión',
    steps: [{ action: 'comment', with: { body: '@{{task.owner}} ¿seguimos?' } }],
  }

  it('saves them, reads them back as a list, and the pipelines build without them', () => {
    const definitions = store()
    definitions.put('app-1', 'steps', ask)
    definitions.put('app-1', 'pipeline', { id: 'solo', on: ['x'], do: [{ function: 'record' }] })
    const docs = definitions.source('app-1').read()
    expect(docs.steps).toEqual([{ path: 'sqlite:app-1/steps/ask-owner', doc: ask }])
    expect(
      new DefinitionPipelineSource(definitions.source('app-1'), catalogs([])).list(),
    ).toHaveLength(1)
  })

  it('validates them on write: an id and at least one step', () => {
    const definitions = store()
    expect(() => definitions.put('app-1', 'steps', { ...ask, steps: [] })).toThrow(
      'sqlite:app-1/steps/ask-owner: inválido',
    )
    expect(() => definitions.put('app-1', 'steps', { steps: ask.steps })).toThrow(
      'sqlite:app-1/steps/?: inválido',
    )
    expect(definitions.rev('app-1')).toBe(0)
  })

  it('replaceAll and definitionDocsOf carry them', () => {
    const definitions = store()
    const docs = definitionDocsOf({
      id: 'yaml',
      source: { path: 'source.yaml', doc: {} },
      agents: [],
      pipelines: [],
      steps: [{ path: 'steps/ask-owner.yaml', doc: ask }],
    })
    expect(docs.steps).toEqual([ask])
    definitions.replaceAll('app-1', docs)
    expect(
      definitions
        .source('app-1')
        .read()
        .steps?.map((s) => s.doc.id),
    ).toEqual(['ask-owner'])
  })
})
