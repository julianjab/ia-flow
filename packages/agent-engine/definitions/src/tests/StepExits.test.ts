import type { Pipeline } from '@ia-flow/agent-engine'
import { describe, expect, it } from 'vitest'
import { DefinitionPipelineSource } from '../DefinitionSource.js'
import { MemorySource, pipelineDoc } from './memory.js'

/** Un custodio con una salida que sólo ofrece la pipeline que la pide (`resolved`). */
const steward = (extra: Record<string, unknown> = {}) => ({
  path: 'mem:agents/steward',
  doc: {
    id: 'steward',
    provider: 'fake',
    prompt: 'p',
    exits: {
      continue: { description: 'Sigue el plan.', default: 'end' },
      escalate: { description: 'Hace falta una persona.', default: 'end' },
      resolved: { description: 'La duda ya no aplica.', default: 'end', optional: true },
    },
    ...extra,
  } as never,
})

function load(
  step: Record<string, unknown>,
  pipeline: Record<string, unknown> = {},
  agent = steward(),
): Pipeline {
  const [built] = new DefinitionPipelineSource(
    new MemorySource({
      id: 's',
      agents: [agent],
      pipelines: [
        pipelineDoc({ id: 'recheck', on: ['e'], do: [{ agent: 'steward', ...step }], ...pipeline }),
      ],
    }),
    { functions: { comment: () => undefined } },
  ).list()
  return built as Pipeline
}

const exitsOf = (pipeline: Pipeline) =>
  Object.fromEntries(pipeline.routesOf('steward', undefined).exits.map((exit) => [exit.name, exit]))

describe('salidas optional y exits del paso', () => {
  it('sin exits del paso, el agente ofrece sus salidas menos las optional', () => {
    expect(Object.keys(exitsOf(load({})))).toEqual(['continue', 'escalate'])
  })

  it('una optional no se puede reclamar donde no se ofrece', () => {
    expect(() => load({}, { outcomes: { resolved: 'end' } })).toThrow(
      /ningún paso del do declara la salida "resolved"/,
    )
  })

  it('exits del paso es una lista blanca: sólo esas, con su texto y su reporte encima', () => {
    const pipeline = load(
      {
        exits: {
          resolved: {},
          escalate: { description: 'La duda sigue en pie.', report: null },
        },
      },
      { outcomes: { escalate: 'end' } },
    )
    const exits = exitsOf(pipeline)
    // En el orden del agente, no en el del paso.
    expect(Object.keys(exits)).toEqual(['escalate', 'resolved'])
    expect(exits.resolved?.when).toBe('La duda ya no aplica.')
    expect(exits.resolved?.origin).toBe('agent')
    expect(exits.escalate?.when).toBe('La duda sigue en pie.')
    expect(exits.escalate?.report).toBeNull()
    expect(exits.escalate?.origin).toBe('step')
  })

  it('el reporte del paso reemplaza al del agente para esa salida', () => {
    const pipeline = load({
      exits: { continue: { report: { function: 'comment', id: 'step-report' } } },
    })
    expect(exitsOf(pipeline).continue?.report?.id).toBe('step-report')
  })

  it('outcomes sobre una salida que el paso no ofrece no carga', () => {
    expect(() => load({ exits: { resolved: {} } }, { outcomes: { continue: 'end' } })).toThrow(
      /ningún paso del do declara la salida "continue"/,
    )
  })

  it('un paso no inventa salidas ni se queda sin ninguna', () => {
    expect(() => load({ exits: { approve: {} } })).toThrow(
      /exits del paso nombra approve, que el agente no declara — declara: continue, escalate, resolved/,
    )
    expect(() => load({ exits: {} })).toThrow(/exits del paso vacío/)
  })

  it('un agente con todas sus salidas optional sólo corre en un paso que las nombra', () => {
    const allOptional = steward({
      exits: { resolved: { description: 'ya no aplica', default: 'end', optional: true } },
    })
    expect(() => load({}, {}, allOptional)).toThrow(/todas sus salidas son optional/)
    expect(Object.keys(exitsOf(load({ exits: { resolved: {} } }, {}, allOptional)))).toEqual([
      'resolved',
    ])
  })

  it('el schema del paso: cada salida es {} o { description, report }', () => {
    expect(() => load({ exits: { resolved: { default: 'end' } } })).toThrow()
  })
})
