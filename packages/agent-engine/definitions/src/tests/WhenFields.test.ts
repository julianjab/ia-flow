import { describe, expect, it } from 'vitest'
import type { Catalogs } from '../Catalogs.js'
import { DefinitionPipelineSource } from '../DefinitionSource.js'
import { EventCatalog } from '../EventCatalog.js'
import type { SourceDocs } from '../SourceBuilder.js'
import { MemorySource, pipelineDoc } from './memory.js'

const events = new EventCatalog([
  {
    type: 'issue.status_changed',
    fields: [
      { path: 'to', type: 'string' },
      { path: 'item.labels', type: 'list' },
      { path: 'item.status', type: 'string' },
    ],
  },
  {
    type: 'issue_comment',
    fields: [
      { path: 'body', type: 'string' },
      { path: 'author', type: 'string' },
    ],
  },
])

const eq = (field: string, value: unknown = 'x') => ({ field, op: 'eq', value })

function load(docs: Partial<SourceDocs>, catalogs: Catalogs = { events }) {
  return new DefinitionPipelineSource(
    new MemorySource({ id: 's', agents: [], pipelines: [], ...docs }),
    catalogs,
  )
}

describe('los campos de un when se validan contra el catálogo de eventos al cargar', () => {
  it('el when de la pipeline: un campo que el evento no trae no carga, y dice dónde', () => {
    const bad = pipelineDoc({
      id: 'p',
      on: ['issue.status_changed'],
      when: [eq('item.lables')],
      do: [{ emit: 'x' }],
    })
    expect(() => load({ pipelines: [bad] })).toThrow(
      /mem:pipelines\/p: when: "item.lables" no es un campo de issue.status_changed — ¿item.labels\?/,
    )
  })

  it('el when de un paso, de un interruptOn, de un maxRuns y de un injects también', () => {
    const on = ['issue.status_changed']
    const step = pipelineDoc({ id: 's', on, do: [{ emit: 'x', when: [eq('nope')] }] })
    expect(() => load({ pipelines: [step] })).toThrow(/do\[0\]: when: "nope"/)

    const interrupt = pipelineDoc({
      id: 'i',
      on,
      ifRunning: 'interrupt',
      interruptOn: [{ on: ['issue_comment'], when: [eq('autor')] }],
      do: [{ emit: 'x' }],
    })
    expect(() => load({ pipelines: [interrupt] })).toThrow(
      /interruptOn\[0\].when: "autor" .*¿author\?/,
    )

    const runs = pipelineDoc({
      id: 'r',
      on,
      maxRuns: {
        max: 2,
        resetOn: [{ on: ['issue_comment'], when: [eq('bdy')] }],
        onExhausted: [{ emit: 'x' }],
      },
      do: [{ emit: 'x' }],
    })
    expect(() => load({ pipelines: [runs] })).toThrow(/maxRuns.resetOn\[0\].when: "bdy"/)

    const agent = {
      path: 'mem:agents/dev',
      doc: {
        id: 'dev',
        provider: 'fake',
        prompt: 'p',
        injects: [{ on: ['issue_comment'], when: [eq('body'), eq('athor')] }],
      } as never,
    }
    const uses = pipelineDoc({ id: 'u', on, do: [{ agent: 'dev' }] })
    expect(() => load({ agents: [agent], pipelines: [uses] })).toThrow(
      /mem:agents\/dev: injects\[0\].when: "athor"/,
    )
  })

  it('lo que sí trae pasa: campos del evento, steps.* y valueFrom', () => {
    const ok = pipelineDoc({
      id: 'ok',
      on: ['issue.status_changed'],
      when: [eq('to'), { field: 'item.labels', op: 'contains', value: 'x' }],
      do: [
        { emit: 'x', when: [{ field: 'to', op: 'neq', valueFrom: 'item.status' }] },
        { emit: 'y', when: [eq('steps.x.result')] },
      ],
    })
    expect(
      load({ pipelines: [ok] })
        .list()
        .map((p) => p.id),
    ).toEqual(['ok'])
  })

  it('sin catálogo, o con un evento que el catálogo no conoce, no se valida nada', () => {
    const unknown = pipelineDoc({
      id: 'k',
      on: ['custom.thing'],
      when: [eq('whatever')],
      do: [{ emit: 'x' }],
    })
    expect(load({ pipelines: [unknown] }).list()).toHaveLength(1)
    const typo = pipelineDoc({
      id: 't',
      on: ['issue.status_changed'],
      when: [eq('nope')],
      do: [{ emit: 'x' }],
    })
    expect(load({ pipelines: [typo] }, {}).list()).toHaveLength(1)
  })

  it('con unknownWhenField: warn, carga igual (y avisa en el log)', () => {
    const typo = pipelineDoc({
      id: 't',
      on: ['issue.status_changed'],
      when: [eq('nope')],
      do: [{ emit: 'x' }],
    })
    expect(load({ pipelines: [typo] }, { events, unknownWhenField: 'warn' }).list()).toHaveLength(1)
  })

  it('los events/ de la fuente se suman al catálogo, y extends hereda los campos', () => {
    const own = {
      path: 'mem:events/lead',
      doc: {
        id: 'lead.created',
        extends: 'issue_comment',
        fields: { 'lead.id': 'number', 'lead.stage': { type: 'string', values: ['new'] } },
      } as never,
    }
    const uses = pipelineDoc({
      id: 'l',
      on: ['lead.created'],
      when: [eq('lead.id', 1), eq('author')],
      do: [{ emit: 'x', when: [eq('lead.stge')] }],
    })
    expect(() => load({ events: [own], pipelines: [uses] })).toThrow(
      /"lead.stge" no es un campo de lead.created — ¿lead.stage\?/,
    )

    const orphan = { path: 'mem:events/o', doc: { id: 'o', extends: 'nope' } as never }
    expect(() => load({ events: [orphan] })).toThrow(/mem:events\/o: el evento "o" extiende "nope"/)
  })

  it('los fields de un whenText (pipeline y paso) se validan como un when', () => {
    const on = ['issue_comment']
    const fields = (bad: string) => ({ text: 'pide un cambio', fields: ['body', bad] })
    const pipeline = pipelineDoc({ id: 'p', on, whenText: fields('bodi'), do: [{ emit: 'x' }] })
    expect(() => load({ pipelines: [pipeline] })).toThrow(
      /mem:pipelines\/p: whenText: fields: "bodi" no es un campo de issue_comment — ¿body\?/,
    )
    const step = pipelineDoc({ id: 's', on, do: [{ emit: 'x', whenText: fields('autor') }] })
    expect(() => load({ pipelines: [step] })).toThrow(/do\[0\]: whenText: fields: "autor"/)
    const ok = pipelineDoc({ id: 'ok', on, whenText: fields('author'), do: [{ emit: 'x' }] })
    expect(load({ pipelines: [ok] }).list()[0]?.whenText).toEqual({
      text: 'pide un cambio',
      fields: ['body', 'author'],
    })
  })

  it('item.* dentro de un forEach es el elemento, no la card: no se valida', () => {
    const each = pipelineDoc({
      id: 'e',
      on: ['issue.status_changed'],
      do: [{ emit: 'x', forEach: 'item.labels', when: [eq('item.name')] }],
    })
    expect(load({ pipelines: [each] }).list()).toHaveLength(1)
  })
})
