import {
  Action,
  createEvent,
  EventBus,
  type PipelineExecutionContext,
  ProviderRegistry,
} from '@ia-flow/agent-engine'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { DefinitionPipelineSource } from '../DefinitionSource.js'
import { MemorySource, pipelineDoc } from './memory.js'

const CiInput = z.strictObject({ since: z.string().optional() })

/** Un `pr_ci` de juguete: devuelve la rama que le fija el test. */
class Ci extends Action<typeof CiInput> {
  readonly description = 'el CI del PR'
  readonly input = CiInput
  verdict: string | undefined = 'green'
  readonly received: unknown[] = []

  constructor() {
    super({ id: 'pr_ci' })
  }

  async execute(input: z.infer<typeof CiInput>, _ctx: PipelineExecutionContext) {
    this.received.push(input)
    return { sha: 'a1', ...(this.verdict ? { branch: this.verdict } : {}) }
  }
}

class Note extends Action<z.ZodObject> {
  readonly description = 'anota'
  readonly input = z.strictObject({})
  calls = 0

  constructor() {
    super({ id: 'note' })
  }

  async execute() {
    this.calls++
    return 'ok'
  }
}

const gate = (check: unknown) =>
  pipelineDoc({
    id: 'gate',
    on: ['review'],
    do: [
      {
        pause: 'wait-ci',
        check,
        branches: {
          green: { on: ['check_suite'], to: { action: 'note' } },
          red: { on: ['check_suite'] },
        },
        timeout: { after: '40m' },
      },
    ],
  })

function sourceWith(check: unknown) {
  const ci = new Ci()
  const note = new Note()
  const source = new DefinitionPipelineSource(
    new MemorySource({ id: 's', agents: [], pipelines: [gate(check)] }),
    { providers: new ProviderRegistry(), actions: { pr_ci: ci, note } } as never,
  )
  return { ci, note, source }
}

describe('PauseStepFactory — check', () => {
  it('`check: { action, with }` arma el sondeo: con el CI terminado sigue por su rama sin pausar', async () => {
    const { ci, note, source } = sourceWith({ action: 'pr_ci', with: { since: 'x' } })
    const [pipeline] = source.list()
    await pipeline?.execute({
      event: createEvent('review', {}),
      steps: {},
      bus: new EventBus(),
      pipelineId: 'gate',
    })
    expect(ci.received).toEqual([{ since: 'x' }])
    expect(note.calls).toBe(1)
  })

  it('el sondeo tiene que ser una acción', () => {
    expect(() => sourceWith({ pause: 'otra', timeout: { after: '1m' } }).source.list()).toThrow(
      /do\[0\]\.check: el sondeo tiene que ser una acción/,
    )
  })
})
