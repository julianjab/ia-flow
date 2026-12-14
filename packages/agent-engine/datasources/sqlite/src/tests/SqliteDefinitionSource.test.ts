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
import { RevConflictError, SqliteDefinitionSource } from '../SqliteDefinitionSource.js'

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
