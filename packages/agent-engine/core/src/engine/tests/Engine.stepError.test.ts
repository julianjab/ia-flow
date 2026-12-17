import { describe, expect, it } from 'vitest'
import { Agent } from '../../agent/Agent.js'
import { ProviderRegistry } from '../../agent/Provider.js'
import { createEvent, type DomainEvent } from '../../events/DomainEvent.js'
import { EventBus } from '../../events/EventBus.js'
import { FunctionAction } from '../../pipeline/actions/FunctionAction.js'
import { Pipeline } from '../../pipeline/Pipeline.js'
import { ERROR_STEP, type StepError } from '../../pipeline/Runnable.js'
import { Engine } from '../Engine.js'
import { StaticPipelineSource } from '../PipelineSource.js'

const TASK = { projectId: 'p', issue: 7 }
const event = (type: string, payload: Record<string, unknown> = {}): DomainEvent =>
  createEvent(type, payload, { scope: TASK })

/** Un paso que anota lo que ve en `steps.error`: lo que leería un `post_notice` del `onError`. */
function notice(seen: Array<StepError | undefined>) {
  return new FunctionAction({
    id: 'notice',
    fn: (ctx) => void seen.push(ctx.steps[ERROR_STEP] as StepError | undefined),
  })
}

const failingAction = (message: string) =>
  new FunctionAction({
    id: 'request_review',
    fn: () => {
      throw new Error(message)
    },
  })

const failingAgent = (id: string) =>
  new Agent(
    { id, provider: 'fake', prompt: 'p' },
    new ProviderRegistry().register({
      id: 'fake',
      run: async () => Promise.reject(new Error('staging caído')),
    }),
  )

describe('steps.error: qué falló, para el onError', () => {
  it('una acción que falla: el onError de la pipeline ve el paso, el tipo y el mensaje', async () => {
    const seen: Array<StepError | undefined> = []
    const pipeline = new Pipeline({
      id: 'review',
      on: ['a'],
      do: [failingAction('CI corriendo')],
      onError: { to: notice(seen) },
    })
    const source = new StaticPipelineSource([pipeline], { id: 'proj' })
    await new Engine({ bus: new EventBus(), pipelines: source }).dispatch(event('a'))
    expect(seen).toEqual([
      { step: 'request_review', kind: 'action', message: 'CI corriendo', pipeline: 'review' },
    ])
  })

  it('una acción que falla: el onError del proyecto también lo ve', async () => {
    const seen: Array<StepError | undefined> = []
    const source = new StaticPipelineSource(
      [new Pipeline({ id: 'review', on: ['a'], do: [failingAction('CI corriendo')] })],
      { id: 'proj', defaults: { onError: { to: notice(seen) } } },
    )
    await new Engine({ bus: new EventBus(), pipelines: source }).dispatch(event('a'))
    expect(seen).toEqual([
      { step: 'request_review', kind: 'action', message: 'CI corriendo', pipeline: 'review' },
    ])
  })

  it('el mensaje va con los secretos tapados: termina en un comentario', async () => {
    const seen: Array<StepError | undefined> = []
    const token = `ghp_${'a'.repeat(36)}`
    const pipeline = new Pipeline({
      id: 'review',
      on: ['a'],
      do: [failingAction(`401 con ${token}`)],
      onError: { to: notice(seen) },
    })
    const source = new StaticPipelineSource([pipeline], { id: 'proj' })
    await new Engine({ bus: new EventBus(), pipelines: source }).dispatch(event('a'))
    expect(seen[0]?.message).toBe('401 con ghp_[REDACTED]')
  })

  it('un agente que falla, con el onError del proyecto como flujo anidado: lo ve con su ctx', async () => {
    const seen: Array<StepError | undefined> = []
    const bus = new EventBus()
    const source = new StaticPipelineSource(
      [new Pipeline({ id: 'build', on: ['build'], do: [failingAgent('fix')] })],
      { id: 'proj', defaults: { onError: { to: notice(seen) } } },
    )
    const engine = new Engine({ bus, pipelines: source })
    const stop = engine.start()
    try {
      await bus.publish(event('build')).catch(() => undefined)
    } finally {
      stop()
    }
    expect(seen).toEqual([
      { step: 'fix', kind: 'agent', message: 'staging caído', pipeline: 'build' },
    ])
  })

  it('el flujo del proyecto re-despachado, sin la corrida: steps.error sale del evento', async () => {
    const seen: Array<StepError | undefined> = []
    const source = new StaticPipelineSource(
      [new Pipeline({ id: 'build', on: ['build'], do: [failingAgent('fix')] })],
      { id: 'proj', defaults: { onError: { to: notice(seen) } } },
    )
    const engine = new Engine({ bus: new EventBus(), pipelines: source })
    await engine.dispatch(
      event('agent.fix.failed', {
        agent: 'fix',
        pipeline: 'build',
        error: `falló con xoxb-${'1'.repeat(20)}`,
        handledBy: 'onError',
        origin: 'project',
      }),
    )
    expect(seen).toEqual([
      { step: 'fix', kind: 'agent', message: 'falló con xoxb-[REDACTED]', pipeline: 'build' },
    ])
  })

  it('sin fallo no hay steps.error', async () => {
    const seen: Array<StepError | undefined> = []
    const pipeline = new Pipeline({ id: 'ok', on: ['a'], do: [notice(seen)] })
    const source = new StaticPipelineSource([pipeline], { id: 'proj' })
    await new Engine({ bus: new EventBus(), pipelines: source }).dispatch(event('a'))
    expect(seen).toEqual([undefined])
  })
})
