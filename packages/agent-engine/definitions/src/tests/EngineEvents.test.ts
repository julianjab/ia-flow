import { describe, expect, it } from 'vitest'
import type { Catalogs } from '../Catalogs.js'
import { DefinitionPipelineSource } from '../DefinitionSource.js'
import { EventCatalog } from '../EventCatalog.js'
import { engineEventSchemas } from '../engineEvents.js'
import type { SourceDocs } from '../SourceBuilder.js'
import { MemorySource, pipelineDoc } from './memory.js'

const app: Catalogs = { events: new EventCatalog([{ type: 'build', fields: [] }]) }

const agentDoc = (id: string, extra: Record<string, unknown> = {}) => ({
  path: `mem:agents/${id}`,
  doc: { id, provider: 'fake', prompt: 'p', ...extra } as never,
})

const reviewer = agentDoc('reviewer', {
  exits: { approved: { default: 'end' }, back_to_build: { default: 'end' } },
})

const eq = (field: string, value: unknown = 'x') => ({ field, op: 'eq', value })

function load(docs: Partial<SourceDocs>, catalogs: Catalogs = app) {
  return new DefinitionPipelineSource(
    new MemorySource({
      id: 's',
      agents: [reviewer],
      pipelines: [pipelineDoc({ id: 'review', on: ['build'], do: [{ agent: 'reviewer' }] })],
      ...docs,
    }),
    catalogs,
  ).list()
}

const listening = (on: string, when: object[]) =>
  pipelineDoc({ id: 'after', on: [on], when, do: [{ emit: 'x' }] })

describe('los eventos del engine están en el catálogo', () => {
  it('por agente: cada salida que declara, failed e interrupted; por pipeline con maxRuns, exhausted', () => {
    const types = engineEventSchemas({
      agents: [
        { id: 'reviewer', exits: ['approved', 'back_to_build'] },
        { id: 'fix', exits: [] },
      ],
      exhaustible: ['build'],
    }).map((schema) => schema.type)
    expect(types).toEqual([
      'agent.reviewer.approved',
      'agent.reviewer.back_to_build',
      'agent.reviewer.failed',
      'agent.reviewer.interrupted',
      'agent.fix.done',
      'agent.fix.failed',
      'agent.fix.interrupted',
      'pipeline.build.exhausted',
    ])
  })

  it('un when sobre una salida mira los campos del payload que arma el core', () => {
    expect(() =>
      load({
        pipelines: [
          pipelineDoc({ id: 'review', on: ['build'], do: [{ agent: 'reviewer' }] }),
          listening('agent.reviewer.approved', [eq('claimed', false), eq('payload.reason')]),
        ],
      }),
    ).not.toThrow()
    expect(() =>
      load({
        pipelines: [
          pipelineDoc({ id: 'review', on: ['build'], do: [{ agent: 'reviewer' }] }),
          listening('agent.reviewer.approved', [eq('claimd', false)]),
        ],
      }),
    ).toThrow(
      /mem:pipelines\/after: when: "claimd" no es un campo de agent.reviewer.approved — ¿claimed\?/,
    )
  })

  it('failed e interrupted traen lo suyo: error y origin, interruption', () => {
    expect(() =>
      load({
        pipelines: [
          pipelineDoc({ id: 'review', on: ['build'], do: [{ agent: 'reviewer' }] }),
          listening('agent.reviewer.failed', [eq('origin', 'project'), eq('error')]),
          pipelineDoc({
            id: 'notice',
            on: ['agent.reviewer.interrupted'],
            when: [eq('interruption.by')],
            do: [{ emit: 'y' }],
          }),
        ],
      }),
    ).not.toThrow()
    expect(() =>
      load({
        pipelines: [
          pipelineDoc({ id: 'review', on: ['build'], do: [{ agent: 'reviewer' }] }),
          listening('agent.reviewer.failed', [eq('claimed', false)]),
        ],
      }),
    ).toThrow(/"claimed" no es un campo de agent.reviewer.failed/)
  })

  it('una salida que el agente no declara no está: el when no se juzga, como cualquier evento desconocido', () => {
    expect(() =>
      load({
        pipelines: [
          pipelineDoc({ id: 'review', on: ['build'], do: [{ agent: 'reviewer' }] }),
          listening('agent.reviewer.shipped', [eq('whatever')]),
        ],
      }),
    ).not.toThrow()
  })

  it('sin catálogo de la app no se valida nada, como antes', () => {
    expect(() =>
      load(
        {
          pipelines: [
            pipelineDoc({ id: 'review', on: ['build'], do: [{ agent: 'reviewer' }] }),
            listening('agent.reviewer.approved', [eq('claimd', false)]),
          ],
        },
        {},
      ),
    ).not.toThrow()
  })

  it('con inheritedFields, un flujo filtra por la task que el evento del engine hereda', () => {
    const inherited: Catalogs = {
      ...app,
      inheritedFields: [{ path: 'item.labels', type: 'list' }],
    }
    const capped = pipelineDoc({
      id: 'review',
      on: ['build'],
      do: [{ agent: 'reviewer' }],
      maxRuns: { max: 1 },
    })
    const flow = (on: string) =>
      listening(on, [{ field: 'item.labels', op: 'contains', value: 'ai-flow' }])
    for (const on of ['agent.reviewer.approved', 'pipeline.review.exhausted']) {
      expect(() => load({ pipelines: [capped, flow(on)] }, inherited)).not.toThrow()
      expect(() => load({ pipelines: [capped, flow(on)] })).toThrow(/item\.labels/)
    }
  })

  it('exhausted trae el evento que agotó el tope en trigger: un when sobre su payload carga', () => {
    const capped = pipelineDoc({
      id: 'review',
      on: ['build'],
      do: [{ agent: 'reviewer' }],
      maxRuns: { max: 1 },
    })
    const flow = listening('pipeline.review.exhausted', [
      eq('trigger.type', 'build'),
      eq('trigger.payload.conclusion', 'failure'),
    ])
    expect(() => load({ pipelines: [capped, flow] })).not.toThrow()
    const typo = listening('pipeline.review.exhausted', [eq('triger.type', 'build')])
    expect(() => load({ pipelines: [capped, typo] })).toThrow(/triger\.type/)
  })
})
