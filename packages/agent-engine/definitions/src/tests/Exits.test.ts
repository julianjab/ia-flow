import { type Pipeline, submitSchemaFor } from '@ia-flow/agent-engine'
import { addLogSink } from '@ia-flow/telemetry'
import { describe, expect, it } from 'vitest'
import { DefinitionPipelineSource } from '../DefinitionSource.js'
import { AgentDoc } from '../schema.js'
import { MemorySource, pipelineDoc } from './memory.js'

const agentDoc = (id: string, extra: Record<string, unknown>) => ({
  path: `mem:agents/${id}`,
  doc: { id, provider: 'fake', prompt: 'p', ...extra } as never,
})

function load(agent: Record<string, unknown>, pipeline: Record<string, unknown> = {}): Pipeline {
  const [built] = new DefinitionPipelineSource(
    new MemorySource({
      id: 's',
      agents: [agentDoc('reviewer', agent)],
      pipelines: [
        pipelineDoc({ id: 'review', on: ['review'], do: [{ agent: 'reviewer' }], ...pipeline }),
      ],
    }),
    { functions: { ship: () => undefined, notify: () => undefined, comment: () => undefined } },
  ).list()
  return built as Pipeline
}

describe('exits de un agente (la forma v3)', () => {
  it('description, default, input y report se compilan a las rutas base del core', () => {
    const pipeline = load({
      exits: {
        approved: {
          description: 'El PR cumple el PRD.',
          input: {
            reason: { type: 'string', description: 'por qué' },
            risky: { type: 'boolean', optional: true },
          },
          default: [
            { function: 'ship', id: 'ship' },
            { function: 'notify', id: 'notify' },
          ],
        },
        back_to_build: {
          description: 'Hay hallazgos.',
          default: 'end',
          report: { function: 'comment', id: 'own-report' },
        },
      },
    })
    const routes = pipeline.routesOf('reviewer', undefined)
    const byName = Object.fromEntries(routes.exits.map((exit) => [exit.name, exit]))
    expect(byName.approved?.when).toBe('El PR cumple el PRD.')
    expect(byName.approved?.targets.map((t) => t.id)).toEqual(['ship', 'notify'])
    expect(byName.approved?.origin).toBe('agent')
    expect(Object.keys(submitSchemaFor('reviewer', byName.approved as never).shape)).toEqual([
      'reason',
      'risky',
    ])
    expect(byName.back_to_build?.targets).toEqual([])
    expect(byName.back_to_build?.report?.id).toBe('own-report')
  })

  it('una salida sin default es sólo vocabulario: la pipeline la reclama en outcomes', () => {
    expect(() => load({ exits: { doubt: { description: 'Falta una decisión.' } } })).toThrow(
      /la salida "doubt" no tiene destino/,
    )
    const pipeline = load(
      { exits: { doubt: { description: 'Falta una decisión.' } } },
      { outcomes: { doubt: { function: 'notify', id: 'ask' } } },
    )
    const doubt = pipeline
      .routesOf('reviewer', undefined)
      .exits.find((exit) => exit.name === 'doubt')
    expect(doubt?.targets.map((t) => t.id)).toEqual(['ask'])
    expect(doubt?.origin).toBe('step')
  })

  it('routes (la forma vieja) sigue cargando, igual que antes; con exits a la vez no', () => {
    const pipeline = load({
      routes: { approved: { when: 'ok', to: { function: 'ship', id: 'ship' } } },
    })
    const approved = pipeline.routesOf('reviewer', undefined).exits[0]
    expect(approved?.when).toBe('ok')
    expect(approved?.targets.map((t) => t.id)).toEqual(['ship'])
    expect(() =>
      load({ routes: { approved: { to: 'end' } }, exits: { approved: { default: 'end' } } }),
    ).toThrow(/mem:agents\/reviewer: exits y routes a la vez — las salidas van en exits/)
  })

  it('routes avisa una vez por carga, con cada lugar una sola vez (un agente con brief se arma por paso)', () => {
    const warns: string[] = []
    const stop = addLogSink((record) => {
      if (record.level === 'warn') warns.push(record.message)
    })
    try {
      const source = new DefinitionPipelineSource(
        new MemorySource({
          id: 's',
          agents: [
            agentDoc('reviewer', {
              routes: { approved: { to: 'end' }, doubt: { to: 'end' }, gone: { to: 'end' } },
            }),
          ],
          pipelines: [
            pipelineDoc({ id: 'a', on: ['e'], do: [{ agent: 'reviewer', brief: 'uno' }] }),
            pipelineDoc({
              id: 'b',
              on: ['e'],
              do: [{ agent: 'reviewer', brief: 'dos' }],
              routes: {
                reviewer: { routes: { doubt: { to: { function: 'ship' } }, gone: null } },
              },
            }),
          ],
        }),
        { functions: { ship: () => undefined } },
      )
      expect(source.deprecations).toEqual([
        'mem:agents/reviewer: routes',
        'mem:pipelines/b: routes.reviewer.routes.doubt (en v3, outcomes.reviewer.doubt)',
        'mem:pipelines/b: routes.reviewer.routes.gone: null (en v3, outcomes.reviewer.gone: end)',
      ])
      expect(warns.filter((w) => w.includes('forma vieja routes'))).toHaveLength(1)
      expect(warns[0]).toContain('s: 3 lugar(es) con la forma vieja routes')
    } finally {
      stop()
    }
  })

  it('una fuente en exits no tiene nada que avisar', () => {
    const source = new DefinitionPipelineSource(
      new MemorySource({
        id: 's',
        agents: [agentDoc('reviewer', { exits: { approved: { default: 'end' } } })],
        pipelines: [pipelineDoc({ id: 'a', on: ['e'], do: [{ agent: 'reviewer' }] })],
      }),
    )
    expect(source.deprecations).toEqual([])
  })

  it('el schema: exits es un mapa de salidas con sus cuatro campos; un input de salida no se llama report', () => {
    const base = { id: 'a', provider: 'p', prompt: 'x' }
    expect(AgentDoc.safeParse({ ...base, exits: { done: { default: 'end' } } }).success).toBe(true)
    expect(AgentDoc.safeParse({ ...base, exits: { done: { to: 'end' } } }).success).toBe(false)
    expect(
      AgentDoc.safeParse({ ...base, exits: { done: { input: 'schema-del-catalogo' } } }).success,
    ).toBe(true)
    expect(() =>
      load({ exits: { done: { input: { report: { type: 'string' } }, default: 'end' } } }),
    ).toThrow(/campo "report": está reservado/)
  })
})
