import { describe, expect, it } from 'vitest'
import { Agent } from '../../agent/Agent.js'
import { ProviderRegistry } from '../../agent/Provider.js'
import { createEvent, type DomainEvent } from '../../events/DomainEvent.js'
import { EventBus } from '../../events/EventBus.js'
import { FunctionAction } from '../../pipeline/actions/FunctionAction.js'
import { PauseAction } from '../../pipeline/actions/PauseAction.js'
import { ParallelGroup } from '../../pipeline/ParallelGroup.js'
import { type Checkpoint, Pipeline } from '../../pipeline/Pipeline.js'
import {
  ERROR_STEP,
  type PipelineExecutionContext,
  type StepError,
} from '../../pipeline/Runnable.js'
import { Engine } from '../Engine.js'
import { ExecutionStore } from '../ExecutionStore.js'
import { InMemoryExecutionRepository } from '../InMemoryExecutionRepository.js'
import { InMemoryExecutionStore } from '../InMemoryExecutionStore.js'
import { StaticPipelineSource } from '../PipelineSource.js'

const TASK = { projectId: 'p', issue: 7 }
const event = (type: string, payload: Record<string, unknown> = {}): DomainEvent =>
  createEvent(type, payload, { scope: TASK })

/** Un paso que anota lo que ve en `steps.error`: lo que leería un `post_notice` del `onError`. */
function notice(seen: Array<StepError | undefined>, id = 'notice') {
  return new FunctionAction({
    id,
    fn: (ctx) => void seen.push(ctx.steps[ERROR_STEP] as StepError | undefined),
  })
}

const failingAction = (message: string, extra: Partial<{ onError: { to: FunctionAction } }> = {}) =>
  new FunctionAction({
    id: 'request_review',
    fn: () => {
      throw new Error(message)
    },
    ...extra,
  })

const engineOf = (pipelines: Pipeline[], executions?: ExecutionStore) =>
  new Engine({
    bus: new EventBus(),
    pipelines: new StaticPipelineSource(pipelines, { id: 'proj' }),
    ...(executions ? { executions } : {}),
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

  it('el onError del propio paso también lo ve', async () => {
    const seen: Array<StepError | undefined> = []
    const pipeline = new Pipeline({
      id: 'review',
      on: ['a'],
      do: [failingAction('CI corriendo', { onError: { to: notice(seen) } })],
    })
    await engineOf([pipeline]).dispatch(event('a'))
    expect(seen).toEqual([
      { step: 'request_review', kind: 'action', message: 'CI corriendo', pipeline: 'review' },
    ])
  })

  it('un agente que falla con el onError de la pipeline', async () => {
    const seen: Array<StepError | undefined> = []
    const pipeline = new Pipeline({
      id: 'build',
      on: ['a'],
      do: [failingAgent('fix')],
      onError: { to: notice(seen) },
    })
    await engineOf([pipeline]).dispatch(event('a'))
    expect(seen).toEqual([
      { step: 'fix', kind: 'agent', message: 'staging caído', pipeline: 'build' },
    ])
  })

  it('un grupo que falla: kind group, con el id del grupo', async () => {
    const seen: Array<StepError | undefined> = []
    const member = (id: string) =>
      new Agent(
        { id, provider: 'fake', prompt: 'p', routes: { ok: {} } },
        new ProviderRegistry().register({
          id: 'fake',
          run: async () => Promise.reject(new Error('se cayó')),
        }),
      )
    const gate = new ParallelGroup({
      id: 'gate',
      members: [member('a'), member('b')],
      until: { all: ['ok'] },
      onError: { to: notice(seen) },
    })
    await engineOf([new Pipeline({ id: 'review', on: ['a'], do: [gate] })]).dispatch(event('a'))
    expect(seen).toHaveLength(1)
    expect(seen[0]).toMatchObject({ step: 'gate', kind: 'group', pipeline: 'review' })
  })

  it('sólo dura lo que su onError: lo que sigue en do no lo ve', async () => {
    const seen: Array<StepError | undefined> = []
    const after: Array<StepError | undefined> = []
    const pipeline = new Pipeline({
      id: 'review',
      on: ['a'],
      do: [failingAction('CI corriendo'), notice(after, 'after')],
      onError: { to: notice(seen) },
    })
    await engineOf([pipeline]).dispatch(event('a'))
    expect(seen).toHaveLength(1)
    expect(after).toEqual([undefined])
  })

  it('una corrida reanudada no hereda el error: ni de la corrida, ni de un checkpoint viejo', async () => {
    const seen: Array<StepError | undefined> = []
    const after: Array<StepError | undefined> = []
    const pipeline = new Pipeline({
      id: 'review',
      on: ['a'],
      do: [
        failingAction('CI corriendo'),
        new PauseAction({
          id: 'wait',
          branches: { go: { on: ['go'], to: notice(after, 'after') } },
        }),
      ],
      onError: { to: notice(seen) },
    })
    const repository = new InMemoryExecutionRepository()
    const engine = engineOf([pipeline], new ExecutionStore({ repository }))
    await engine.dispatch(event('a'))
    expect(seen).toHaveLength(1)
    const checkpoint = repository.live().find((record) => record.status === 'paused')?.checkpoint
    expect(checkpoint?.steps).toBeDefined()
    expect(checkpoint?.steps).not.toHaveProperty(ERROR_STEP)
    await engine.dispatch(event('go'))
    expect(after).toEqual([undefined])

    // Un checkpoint guardado antes de este cambio puede traerlo: al reanudar se descarta.
    const stale = { ...(checkpoint as Checkpoint), steps: { [ERROR_STEP]: { step: 'viejo' } } }
    const ctx: PipelineExecutionContext = {
      event: event('go'),
      steps: {},
      bus: new EventBus(),
      pipelineId: 'review',
    }
    await pipeline.execute(ctx, { checkpoint: stale, branch: 'go' })
    expect(after).toEqual([undefined, undefined])
  })

  it('el onExhausted de un maxRuns no ve el error de la corrida anterior', async () => {
    const seen: Array<StepError | undefined> = []
    const exhausted: Array<StepError | undefined> = []
    const pipeline = new Pipeline({
      id: 'build',
      on: ['a'],
      do: [failingAgent('fix')],
      onError: { to: notice(seen) },
      maxRuns: { max: 1, onExhausted: [notice(exhausted, 'exhausted')] },
    })
    const engine = engineOf([pipeline], new InMemoryExecutionStore())
    await engine.dispatch(event('a'))
    await engine.dispatch(event('a'))
    expect(seen).toHaveLength(1)
    expect(exhausted).toEqual([undefined])
  })

  it('una Pipeline armada en código tampoco acepta un paso con id error', () => {
    const step = new FunctionAction({ id: ERROR_STEP, fn: () => undefined })
    expect(() => new Pipeline({ id: 'p', on: ['a'], do: [step] })).toThrow(
      /"error" es un id de paso reservado/,
    )
  })
})
