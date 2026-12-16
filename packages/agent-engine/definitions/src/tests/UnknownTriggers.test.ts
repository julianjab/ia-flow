import { describe, expect, it } from 'vitest'
import { DefinitionPipelineSource } from '../DefinitionSource.js'
import { EventCatalog } from '../EventCatalog.js'
import { unknownTriggers } from '../triggers.js'
import { MemorySource, pipelineDoc } from './memory.js'

const catalog = new EventCatalog([
  { type: 'issue.status_changed', fields: [{ path: 'item.status', type: 'string' }] },
])

const docs = (pipelines: Record<string, unknown>[], agents: Record<string, unknown>[] = []) => ({
  source: { path: 'mem:source', doc: {} },
  agents: agents.map((doc) => ({ path: `mem:agents/${doc.id}`, doc: doc as never })),
  pipelines: pipelines.map((doc) => pipelineDoc(doc)),
})

describe('unknownTriggers: los on que nadie publica', () => {
  it('un on del catálogo, o que emite un emit de la fuente, pasa', () => {
    const found = unknownTriggers(
      docs([
        {
          id: 'board',
          on: ['issue.status_changed'],
          do: [{ emit: 'build.requested', payload: { reason: 'arrival' } }],
        },
        { id: 'build', on: ['build.requested'], do: [{ agent: 'implementer' }] },
      ]),
      catalog,
    )
    expect(found).toEqual([])
  })

  it('un typo, o un tipo que sólo arma una plantilla, avisa con dónde', () => {
    const found = unknownTriggers(
      docs([
        { id: 'board', on: ['issue.status_changed'], do: [{ emit: '{{kind}}.requested' }] },
        { id: 'build', on: ['issue.status_chaged', 'build.requested'], do: [{ agent: 'x' }] },
      ]),
      catalog,
    )
    expect(found).toEqual([
      { path: 'mem:pipelines/build', pipeline: 'build', on: 'issue.status_chaged' },
      { path: 'mem:pipelines/build', pipeline: 'build', on: 'build.requested' },
    ])
  })

  it('un emit anidado (un destino de una salida, el onStart de un agente) cuenta', () => {
    const found = unknownTriggers(
      docs(
        [{ id: 'follow', on: ['work.started'], do: [{ agent: 'x' }] }],
        [{ id: 'x', prompt: 'p', onStart: [{ emit: 'work.started' }] }],
      ),
      catalog,
    )
    expect(found).toEqual([])
  })

  it('sin catálogo no se juzga nada', () => {
    expect(unknownTriggers(docs([{ id: 'p', on: ['lo.que.sea'], do: [] }]), undefined)).toEqual([])
  })

  it('la fuente en vivo los expone, y un evento declarado en events/ lo silencia', () => {
    const memory = new MemorySource({
      id: 's',
      agents: [],
      pipelines: [
        pipelineDoc({
          id: 'triage',
          on: ['change.requested'],
          do: [{ emit: 'noop.done' }],
        }),
      ],
    })
    const source = new DefinitionPipelineSource(memory, { events: catalog } as never)
    expect(source.unknownTriggers.map(({ on }) => on)).toEqual(['change.requested'])

    memory.set({ events: [{ path: 'mem:events/change', doc: { id: 'change.requested' } }] })
    expect(source.unknownTriggers).toEqual([])
  })

  it('lo que la app publica por fuera del catálogo (publishedOutside) no avisa', () => {
    const found = unknownTriggers(
      docs([{ id: 'raw', on: ['github.issues', 'gitlab.issues'], do: [] }]),
      catalog,
      (type) => type.startsWith('github.'),
    )
    expect(found.map(({ on }) => on)).toEqual(['gitlab.issues'])
  })
})
