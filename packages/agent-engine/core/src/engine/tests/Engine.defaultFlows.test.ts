import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { Agent } from '../../agent/Agent.js'
import { ProviderRegistry, type ProviderRunContext } from '../../agent/Provider.js'
import { createEvent, type DomainEvent } from '../../events/DomainEvent.js'
import { EventBus } from '../../events/EventBus.js'
import { FunctionAction } from '../../pipeline/actions/FunctionAction.js'
import { PauseAction } from '../../pipeline/actions/PauseAction.js'
import { DefaultFlowStep, defaultFlowsOf } from '../../pipeline/DefaultFlow.js'
import { Pipeline } from '../../pipeline/Pipeline.js'
import type { PipelineExecutionContext } from '../../pipeline/Runnable.js'
import { DefaultFlowsSource } from '../DefaultFlowsSource.js'
import { Engine } from '../Engine.js'
import { InMemoryExecutionStore } from '../InMemoryExecutionStore.js'
import { StaticPipelineSource } from '../PipelineSource.js'

const TASK = { projectId: 'p', issue: 7 }
const event = (type: string, payload: Record<string, unknown> = {}): DomainEvent =>
  createEvent(type, payload, { scope: TASK })

/** Lo que pasó, en orden: pasos y eventos; y el contexto con el que corrió cada paso. */
function journal() {
  const log: string[] = []
  const seen = new Map<string, PipelineExecutionContext>()
  const bus = new EventBus()
  bus.subscribe('*', (e) => void log.push(`event:${e.type}`))
  const step = (id: string, input?: z.ZodObject) =>
    new FunctionAction({
      id,
      ...(input ? { input: input as never } : {}),
      fn: (ctx, given) => {
        log.push(given ? `${id}(${JSON.stringify(given)})` : id)
        seen.set(id, ctx)
      },
    })
  return { log, seen, bus, step }
}

/** Un agente que entrega `submit_<exit>` con `payload`. */
function agent(id: string, exit: string, payload: Record<string, unknown>, extra = {}) {
  return new Agent(
    { id, provider: 'fake', prompt: 'p', ...extra },
    new ProviderRegistry().register({
      id: 'fake',
      run: async (ctx: ProviderRunContext) => {
        await ctx.tools.find((tool) => tool.name === `submit_${exit}`)?.handler(payload)
        return { outcome: 'success', summary: 'listo' }
      },
    }),
  )
}

async function dispatchListening(engine: Engine, bus: EventBus, trigger: DomainEvent) {
  const stop = engine.start()
  try {
    await bus.publish(trigger)
  } finally {
    stop()
  }
}

describe('Engine — el default de una salida es un flujo', () => {
  it('con el engine escuchando, los destinos base corren en el flujo default, anidado, con el contexto de la corrida', async () => {
    const { log, seen, bus, step } = journal()
    const notify = step('notify', z.strictObject({ channel: z.string() }))
    const fix = agent(
      'fix',
      'done',
      { notify: { channel: 'dev' } },
      { report: step('comment'), routes: { done: { to: [notify, step('close')] } } },
    )
    const build = new Pipeline({
      id: 'build',
      on: ['build'],
      do: [step('prep'), fix, step('after')],
    })
    const source = new StaticPipelineSource([build], { id: 'proj' })
    const engine = new Engine({ bus, pipelines: source, executions: new InMemoryExecutionStore() })

    await dispatchListening(engine, bus, event('build', { title: 'x' }))

    expect(log).toEqual([
      'event:build',
      'prep',
      'comment',
      'event:agent.fix.done',
      'notify({"channel":"dev"})',
      'close',
      'after',
    ])
    // Corrió con la corrida de `build`: su evento, sus `steps`, su ejecución.
    const inside = seen.get('notify') as PipelineExecutionContext
    expect(inside.event.type).toBe('build')
    expect(inside.pipelineId).toBe('build')
    expect(Object.keys(inside.steps)).toEqual(expect.arrayContaining(['prep', 'comment', 'fix']))
    expect(inside.execution?.id).toBeDefined()
    expect(Object.keys(seen.get('after')?.steps ?? {})).toContain('notify')

    const listed = await new DefaultFlowsSource(source).list()
    expect(listed.map((p) => p.id)).toEqual(['build', 'agent-default/fix/done'])
    expect(listed[1]?.implicit).toEqual({ agentId: 'fix', exit: 'done' })
    expect(listed[1]?.on).toEqual(['agent.fix.done'])
    // `implicit` es lo mismo sin las declaradas, y síncrono (para un resumen o un log).
    const declared = source.list() as Pipeline[]
    expect(new DefaultFlowsSource(source).implicit(declared).map((p) => p.id)).toEqual([
      'agent-default/fix/done',
    ])
  })

  it('una salida reclamada por la pipeline corre sus destinos en la ejecución y el flujo default no', async () => {
    const { log, bus, step } = journal()
    const fix = agent('fix', 'done', {}, { routes: { done: { to: step('base') } } })
    const build = new Pipeline({
      id: 'build',
      on: ['build'],
      do: [fix],
      routes: { fix: { routes: { done: { to: step('own') } } } },
    })
    const engine = new Engine({ bus, pipelines: new StaticPipelineSource([build]) })
    await dispatchListening(engine, bus, event('build'))
    expect(log).toEqual(['event:build', 'event:agent.fix.done', 'own'])
  })

  it('explica el flujo default como una pipeline más: corre con claimed false, no con claimed true', async () => {
    const { bus, step } = journal()
    const fix = agent('fix', 'done', {}, { routes: { done: { to: step('base') } } })
    const engine = new Engine({
      bus,
      pipelines: new StaticPipelineSource([
        new Pipeline({ id: 'build', on: ['build'], do: [fix] }),
      ]),
    })
    const exit = (claimed: boolean) => event('agent.fix.done', { agent: 'fix', claimed })
    expect(await engine.explain(exit(false))).toEqual([
      { pipelineId: 'agent-default/fix/done', sourceId: '', verdict: 'ran' },
    ])
    expect(await engine.explain(exit(true))).toMatchObject([
      { pipelineId: 'agent-default/fix/done', verdict: 'mismatch' },
    ])
  })

  it('sin el engine escuchando el bus, la ejecución corre los destinos base como siempre', async () => {
    const { log, bus, step } = journal()
    const fix = agent('fix', 'done', {}, { routes: { done: { to: step('base') } } })
    const engine = new Engine({
      bus,
      pipelines: new StaticPipelineSource([
        new Pipeline({ id: 'build', on: ['build'], do: [fix] }),
      ]),
    })
    await engine.dispatch(event('build'))
    expect(log).toEqual(['event:agent.fix.done', 'base'])
  })

  it('un destino base que pausa se queda en la ejecución: no hay flujo para esa salida', async () => {
    const { log, bus, step } = journal()
    const waitCi = new PauseAction({
      id: 'wait-ci',
      branches: { green: { on: ['check_suite'], to: step('ship') } },
    })
    const fix = agent('fix', 'done', {}, { routes: { done: { to: [step('publish'), waitCi] } } })
    const build = new Pipeline({ id: 'build', on: ['build'], do: [fix] })
    expect(defaultFlowsOf(build)).toEqual([])
    const engine = new Engine({
      bus,
      pipelines: new StaticPipelineSource([build]),
      executions: new InMemoryExecutionStore(),
    })
    await dispatchListening(engine, bus, event('build'))
    expect(log).toEqual(['event:build', 'event:agent.fix.done', 'publish'])
    await dispatchListening(engine, bus, event('check_suite'))
    expect(log.at(-1)).toBe('ship')
  })

  it('el paso de un flujo default sólo corre dentro de su pipeline', async () => {
    const flow = new DefaultFlowStep({ agentId: 'a', exit: 'done', targets: [] })
    await expect(
      flow.run({ event: event('x'), steps: {}, bus: new EventBus(), pipelineId: 'p' }),
    ).rejects.toThrow(/agent-default\/a\/done: sólo corre dentro de su pipeline/)
  })
})
