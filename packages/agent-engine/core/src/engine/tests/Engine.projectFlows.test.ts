import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { Agent } from '../../agent/Agent.js'
import { ProviderRegistry } from '../../agent/Provider.js'
import { createEvent, type DomainEvent } from '../../events/DomainEvent.js'
import { EventBus } from '../../events/EventBus.js'
import { FunctionAction } from '../../pipeline/actions/FunctionAction.js'
import { ProjectErrorFlowStep, projectFlowsOf } from '../../pipeline/DefaultFlow.js'
import { Pipeline } from '../../pipeline/Pipeline.js'
import {
  type ExecutionHandle,
  INTERRUPTION_STEP,
  type PipelineExecutionContext,
} from '../../pipeline/Runnable.js'
import type { ExitDefaults } from '../../routing/ExitRoutes.js'
import { DefaultFlowsSource } from '../DefaultFlowsSource.js'
import { Engine } from '../Engine.js'
import { StaticPipelineSource } from '../PipelineSource.js'

const TASK = { projectId: 'p', issue: 7 }
const event = (type: string, payload: Record<string, unknown> = {}): DomainEvent =>
  createEvent(type, payload, { scope: TASK })

function journal() {
  const log: string[] = []
  const events: DomainEvent[] = []
  const bus = new EventBus()
  bus.subscribe('*', (e) => {
    log.push(`event:${e.type}`)
    events.push(e)
  })
  const step = (id: string) =>
    new FunctionAction({
      id,
      fn: (_ctx, input) => void log.push(input ? `${id}(${JSON.stringify(input)})` : id),
    })
  return { log, events, bus, step }
}

const failing = (id: string, extra: Record<string, unknown> = {}) =>
  new Agent(
    { id, provider: 'fake', prompt: 'p', ...extra },
    new ProviderRegistry().register({
      id: 'fake',
      run: async () => Promise.reject(new Error('staging caído')),
    }),
  )

async function dispatchListening(engine: Engine, bus: EventBus, trigger: DomainEvent) {
  const stop = engine.start()
  try {
    await bus.publish(trigger).catch(() => undefined)
  } finally {
    stop()
  }
}

describe('Engine — el onError y el onInterrupt del proyecto son flujos', () => {
  it('con el engine escuchando, el onError del proyecto corre en project-default/<fuente>/failed, con el Error real y el report del agente', async () => {
    const { log, events, bus, step } = journal()
    const defaults: ExitDefaults = {
      onError: {
        to: [step('publish'), step('block')],
        input: (err) => ({ why: err.message }),
        report: (err) => ({ body: `falló: ${err.message}` }),
      },
    }
    const comment = new FunctionAction({
      id: 'comment',
      input: z.strictObject({ body: z.string() }) as never,
      fn: (_ctx, input) => void log.push(`comment(${JSON.stringify(input)})`),
    })
    const fix = failing('fix', { report: comment })
    const source = new StaticPipelineSource(
      [new Pipeline({ id: 'build', on: ['build'], do: [fix] })],
      {
        id: 'proj',
        defaults,
      },
    )
    await dispatchListening(new Engine({ bus, pipelines: source }), bus, event('build'))

    expect(log).toEqual([
      'event:build',
      'event:agent.fix.failed',
      'comment({"body":"falló: staging caído"})',
      'publish',
      'block',
    ])
    expect(events[1]?.payload).toMatchObject({ handledBy: 'onError', origin: 'project' })

    const listed = await new DefaultFlowsSource(source).list()
    expect(listed.map((p) => p.id)).toEqual(['build', 'project-default/proj/failed'])
    expect(listed[1]?.on).toEqual(['agent.fix.failed'])
  })

  it('un onError del agente o de la pipeline sigue en la ejecución: origin no es project y el flujo no corre', async () => {
    const { log, events, bus, step } = journal()
    const own = failing('own', { onError: { to: step('own-handler') } })
    const source = new StaticPipelineSource([new Pipeline({ id: 'a', on: ['a'], do: [own] })], {
      id: 'proj',
      defaults: { onError: { to: step('project-handler') } },
    })
    const engine = new Engine({ bus, pipelines: source })
    await dispatchListening(engine, bus, event('a'))
    expect(log).toEqual(['event:a', 'event:agent.own.failed', 'own-handler'])
    expect(events[1]?.payload).toMatchObject({ origin: 'agent' })
    expect(await engine.explain(event('agent.own.failed', { origin: 'agent' }))).toMatchObject([
      { pipelineId: 'project-default/proj/failed', verdict: 'mismatch' },
    ])
  })

  it('un onError: null del agente corta también el del proyecto: nadie lo atiende y la corrida falla', async () => {
    const { log, events, bus, step } = journal()
    const quiet = failing('quiet', { onError: null })
    const source = new StaticPipelineSource([new Pipeline({ id: 'a', on: ['a'], do: [quiet] })], {
      id: 'proj',
      defaults: { onError: { to: step('project-handler') } },
    })
    await dispatchListening(new Engine({ bus, pipelines: source }), bus, event('a'))
    expect(log).toEqual(['event:a', 'event:agent.quiet.failed'])
    expect(events[1]?.payload).toMatchObject({ handledBy: null, origin: null })
  })

  it('sin el engine escuchando, la ejecución corre el onError del proyecto como siempre', async () => {
    const { log, bus, step } = journal()
    const source = new StaticPipelineSource(
      [new Pipeline({ id: 'a', on: ['a'], do: [failing('fix')] })],
      { id: 'proj', defaults: { onError: { to: step('block') } } },
    )
    await new Engine({ bus, pipelines: source }).dispatch(event('a'))
    expect(log).toEqual(['event:agent.fix.failed', 'block'])
  })

  it('el onInterrupt del proyecto: la ejecución lo deja al flujo project-default/<fuente>/interrupted, que corre con steps.interruption', async () => {
    const { log, bus, step } = journal()
    const notice = new FunctionAction({
      id: 'notice',
      fn: (ctx) =>
        void log.push(`notice:${(ctx.steps[INTERRUPTION_STEP] as { agent: string }).agent}`),
    })
    const defaults: ExitDefaults = { onInterrupt: { to: notice } }
    const done = new Agent(
      { id: 'dev', provider: 'fake', prompt: 'p' },
      new ProviderRegistry().register({ id: 'fake', run: async () => ({ outcome: 'success' }) }),
    )
    const build = new Pipeline({ id: 'build', on: ['build'], do: [done, step('after')] })
    const execution: ExecutionHandle = {
      id: 'exec-1',
      interruption: { by: 'review', event: 'status_changed', reason: 'llegó review' },
      enter() {},
      leave() {},
      drain: () => [],
      pause() {},
    }
    const ctx = (defaultFlows: boolean): PipelineExecutionContext => ({
      event: event('build'),
      steps: {},
      bus,
      pipelineId: 'build',
      defaults,
      execution,
      ...(defaultFlows ? { defaultFlows } : {}),
    })

    // Delegado: la ejecución publica el evento con origin project y no corre el onInterrupt.
    await build.execute(ctx(true))
    expect(log).toEqual(['event:agent.dev.interrupted'])
    // Sin flujos: la ejecución lo corre, como siempre.
    await build.execute(ctx(false))
    expect(log).toEqual([
      'event:agent.dev.interrupted',
      'event:agent.dev.interrupted',
      'notice:dev',
    ])

    const flows = projectFlowsOf('proj', defaults, ['dev', 'reviewer'])
    expect(flows.map((f) => [f.id, f.on])).toEqual([
      ['project-default/proj/interrupted', ['agent.dev.interrupted', 'agent.reviewer.interrupted']],
    ])
    expect(projectFlowsOf(undefined, defaults, ['dev'])).toEqual([])
    expect(projectFlowsOf('proj', {}, ['dev'])).toEqual([])
  })

  it('el paso de un flujo del proyecto sólo corre dentro de su pipeline', async () => {
    const flow = new ProjectErrorFlowStep('proj', { to: [] })
    await expect(
      flow.run({ event: event('x'), steps: {}, bus: new EventBus(), pipelineId: 'p' }),
    ).rejects.toThrow(/project-default\/proj\/failed: sólo corre dentro de su pipeline/)
  })
})
