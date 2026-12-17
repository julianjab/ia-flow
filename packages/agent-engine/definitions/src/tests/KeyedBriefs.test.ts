import { createEvent, EventBus, ProviderRegistry } from '@ia-flow/agent-engine'
import { describe, expect, it } from 'vitest'
import { DefinitionPipelineSource } from '../DefinitionSource.js'
import { MemorySource, pipelineDoc } from './memory.js'

/** Un implementer cuyo provider anota el prompt con que corrió. */
function source(step: Record<string, unknown>) {
  const prompts: string[] = []
  const providers = new ProviderRegistry().register({
    id: 'fake',
    run: async (ctx) => {
      prompts.push(ctx.prompt)
      return { outcome: 'success' }
    },
  })
  const pipelines = new DefinitionPipelineSource(
    new MemorySource({
      id: 's',
      agents: [
        {
          path: 'mem:agents/implementer',
          doc: { id: 'implementer', provider: 'fake', prompt: 'Implementá.' } as never,
        },
      ],
      pipelines: [
        pipelineDoc({
          id: 'build',
          on: ['build.requested'],
          do: [{ agent: 'implementer', ...step }],
        }),
      ],
    }),
    { providers } as never,
  )
  return { pipelines, prompts }
}

async function run(step: Record<string, unknown>, payload: Record<string, unknown>) {
  const { pipelines, prompts } = source(step)
  const [pipeline] = pipelines.list()
  await pipeline?.execute({
    event: createEvent('build.requested', payload),
    steps: {},
    bus: new EventBus(),
    pipelineId: 'build',
  })
  return prompts
}

const briefs = { arrival: 'Primera vez.', reentry: 'Pidieron cambios ({{author}}).' }

describe('briefs + briefKey en un paso de agente (YAML)', () => {
  it('elige el brief por el valor del campo y lo interpola con el prompt', async () => {
    expect(
      await run({ briefs, briefKey: 'reason' }, { reason: 'reentry', author: 'octocat' }),
    ).toEqual(['Pidieron cambios (octocat).\n\nImplementá.'])
    expect(await run({ briefs, briefKey: 'reason' }, { reason: 'arrival' })).toEqual([
      'Primera vez.\n\nImplementá.',
    ])
  })

  it('sin clave que coincida ni default, corre sin brief', async () => {
    expect(await run({ briefs, briefKey: 'reason' }, { reason: 'ci_red' })).toEqual(['Implementá.'])
  })

  it('briefs sin briefKey, o junto a brief, no carga', () => {
    expect(() => source({ briefs }).pipelines.list()).toThrow(/briefs y briefKey van juntos/)
    expect(() => source({ briefs, briefKey: 'reason', brief: 'x' }).pipelines.list()).toThrow(
      /brief o briefs/,
    )
  })
})
