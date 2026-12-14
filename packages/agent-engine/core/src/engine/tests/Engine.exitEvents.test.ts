import { describe, expect, it, vi } from 'vitest'
import { Agent } from '../../agent/Agent.js'
import { ProviderRegistry } from '../../agent/Provider.js'
import { Condition } from '../../condition/Condition.js'
import { createEvent, type DomainEvent } from '../../events/DomainEvent.js'
import { EventBus } from '../../events/EventBus.js'
import { FunctionAction } from '../../pipeline/actions/FunctionAction.js'
import { ParallelGroup } from '../../pipeline/ParallelGroup.js'
import { Pipeline, type PipelineProps } from '../../pipeline/Pipeline.js'
import { Engine } from '../Engine.js'
import { InMemoryExecutionStore } from '../InMemoryExecutionStore.js'
import { StaticPipelineSource } from '../PipelineSource.js'

const TASK = { projectId: 'p', issue: 7 }
const event = (type: string, payload: Record<string, unknown> = {}): DomainEvent =>
  createEvent(type, payload, { scope: TASK })

/** Lo que pasó, en orden: los pasos que corrieron y los eventos que salieron al bus. */
function journal() {
  const log: string[] = []
  const events: DomainEvent[] = []
  const bus = new EventBus()
  bus.subscribe('*', (e) => {
    log.push(`event:${e.type}`)
    events.push(e)
  })
  const step = (id: string) => new FunctionAction({ id, fn: () => void log.push(id) })
  return { log, events, bus, step }
}

function agent(id: string, run: () => Promise<unknown>, extra: Record<string, unknown> = {}) {
  return new Agent(
    { id, provider: 'fake', prompt: 'p', ...extra },
    new ProviderRegistry().register({ id: 'fake', run: run as never }),
  )
}

function engineWith(bus: EventBus, pipelines: Pipeline[], executions = false) {
  return new Engine({
    bus,
    pipelines: new StaticPipelineSource(pipelines),
    ...(executions ? { executions: new InMemoryExecutionStore() } : {}),
  })
}

describe('Engine — cómo terminó un agente, como eventos', () => {
  it('la salida sale después del report y antes de los destinos, derivada del evento de la corrida', async () => {
    const { log, events, bus, step } = journal()
    const fix = agent('fix', async () => ({ outcome: 'success', summary: 'patched' }), {
      report: step('comment'),
      routes: { done: {} },
    })
    const pipeline = new Pipeline({
      id: 'build',
      on: ['build'],
      do: [fix, step('after')],
      routes: { fix: { routes: { done: { to: step('move') } } } },
    })
    const trigger = event('build', { title: 'x' })
    await engineWith(bus, [pipeline]).dispatch(trigger)

    expect(log).toEqual(['comment', 'event:agent.fix.done', 'move', 'after'])
    expect(events[0]).toMatchObject({
      type: 'agent.fix.done',
      parentId: trigger.id,
      depth: 1,
      scope: TASK,
      payload: {
        agent: 'fix',
        exit: 'done',
        pipeline: 'build',
        payload: {},
        summary: 'patched',
        claimed: true,
      },
    })
  })

  it('claimed dice si la pipeline le puso destino a la salida o corre lo que el agente trae', async () => {
    const { events, bus, step } = journal()
    const done = agent('done', async () => ({ outcome: 'success' }))
    const own = agent('own', async () => ({ outcome: 'success' }), {
      routes: { done: { to: step('notify') } },
    })
    await engineWith(bus, [new Pipeline({ id: 'p', on: ['e'], do: [done, own] })]).dispatch(
      event('e'),
    )
    expect(events.map((e) => [e.type, (e.payload as { claimed: boolean }).claimed])).toEqual([
      ['agent.done.done', false],
      ['agent.own.done', false],
    ])
  })

  it('con ejecuciones y el engine escuchando el bus, el evento nace dentro de la corrida y no la espera', async () => {
    const { log, events, bus } = journal()
    const fix = agent('fix', async () => ({ outcome: 'success' }))
    const engine = engineWith(bus, [new Pipeline({ id: 'build', on: ['build'], do: [fix] })], true)
    const stop = engine.start()
    bus.subscribe('agent.fix.done', () => void log.push('listener'))
    try {
      await bus.publish(event('build'))
    } finally {
      stop()
    }
    // El suscriptor del tipo corre antes que el de '*' (`EventBus.publish`).
    expect(log).toEqual(['event:build', 'listener', 'event:agent.fix.done'])
    expect(events[1]?.executionId).toBeDefined()
  })

  it('un agente que tira publica agent.<id>.failed antes de su onError, y también si nadie lo cubre', async () => {
    const { log, events, bus, step } = journal()
    const covered = agent('covered', async () => Promise.reject(new Error('staging caído')), {
      onError: { to: step('blocked') },
    })
    const bare = agent('bare', async () => Promise.reject(new Error('sin red')))
    const engine = engineWith(bus, [
      new Pipeline({ id: 'a', on: ['a'], do: [covered] }),
      new Pipeline({ id: 'b', on: ['b'], do: [bare] }),
    ])
    await engine.dispatch(event('a'))
    await engine.dispatch(event('b')).catch(() => undefined)

    expect(log).toEqual(['event:agent.covered.failed', 'blocked', 'event:agent.bare.failed'])
    expect(events[0]?.payload).toEqual({
      agent: 'covered',
      exit: 'failed',
      pipeline: 'a',
      error: 'staging caído',
      handledBy: 'onError',
      origin: 'agent',
    })
    expect(events[1]?.payload).toMatchObject({ error: 'sin red', handledBy: null, origin: null })
  })

  it('la task que agotó el maxRuns publica pipeline.<id>.exhausted antes del onExhausted', async () => {
    const { log, events, bus, step } = journal()
    const fix = agent('fix', async () => ({ outcome: 'success' }))
    const maxRuns: PipelineProps['maxRuns'] = {
      max: 1,
      counter: 'loop',
      onExhausted: [step('blocked')],
    }
    const engine = engineWith(
      bus,
      [new Pipeline({ id: 'build', on: ['build'], do: [fix], maxRuns })],
      true,
    )
    await engine.dispatch(event('build'))
    await engine.dispatch(event('build'))

    expect(log).toEqual(['event:agent.fix.done', 'event:pipeline.build.exhausted', 'blocked'])
    expect(events[1]?.payload).toMatchObject({ pipeline: 'build', counter: 'loop', max: 1 })
    expect(events[1]?.executionId).toBeDefined()
  })

  it('un grupo y sus miembros no publican: la salida del grupo es la transición, la del miembro su voto', async () => {
    const { log, events, bus, step } = journal()
    const member = (id: string) =>
      agent(id, async () => ({ outcome: 'success' }), { routes: { ok: {} } })
    const gate = new ParallelGroup({
      id: 'gate',
      members: [member('a'), member('b')],
      until: { all: ['ok'] },
      routes: { passed: { to: step('ship') }, failed: { to: step('back') } },
    })
    await engineWith(bus, [new Pipeline({ id: 'p', on: ['e'], do: [gate] })]).dispatch(event('e'))
    expect(log).toEqual(['ship'])
    expect(events).toEqual([])
  })

  it('un agente no puede declarar failed ni interrupted: las publica el engine por él', () => {
    expect(() => agent('x', async () => ({}), { routes: { failed: {} } })).toThrow(
      /Agent\(x\): la salida "failed" está reservada — la publica el engine \(agent\.x\.failed\)/,
    )
    expect(() => agent('x', async () => ({}), { routes: { interrupted: {} } })).toThrow(/reservada/)
  })

  it('sin onExhausted, un flujo sobre pipeline.<id>.exhausted atiende el tope con la task del evento', async () => {
    const { log, bus } = journal()
    const fix = agent('fix', async () => ({ outcome: 'success' }))
    const seen: unknown[] = []
    const flow = new Pipeline({
      id: 'build-capped',
      on: ['pipeline.build.exhausted'],
      when: [new Condition({ field: 'item.labels', op: 'contains', value: 'ai-flow' })],
      do: [new FunctionAction({ id: 'notice', fn: (ctx) => void seen.push(ctx.event.payload) })],
    })
    const engine = engineWith(
      bus,
      [new Pipeline({ id: 'build', on: ['build'], do: [fix], maxRuns: { max: 1 } }), flow],
      true,
    )
    engine.start()
    const task = { owner: 'acme', repo: 'tienda-web', number: 7, item: { labels: ['ai-flow'] } }
    await engine.dispatch(event('build', task))
    await engine.dispatch(event('build', task))

    expect(log).toContain('event:pipeline.build.exhausted')
    // El flujo nace adentro de la ejecución que agotó el tope: corre después, sin que dispatch lo espere.
    await vi.waitFor(() =>
      expect(seen).toEqual([
        {
          ...task,
          pipeline: 'build',
          execution: expect.any(String),
          counter: 'build',
          max: 1,
          trigger: { type: 'build', payload: task },
        },
      ]),
    )
  })
})
