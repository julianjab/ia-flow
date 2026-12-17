import { describe, expect, it, vi } from 'vitest'
import { Agent } from '../../agent/Agent.js'
import { ProviderRegistry } from '../../agent/Provider.js'
import { Condition } from '../../condition/Condition.js'
import { createEvent, type DomainEvent } from '../../events/DomainEvent.js'
import { EventBus } from '../../events/EventBus.js'
import { EmitStep } from '../../pipeline/actions/EmitStep.js'
import { PauseAction } from '../../pipeline/actions/PauseAction.js'
import { Pipeline } from '../../pipeline/Pipeline.js'
import { Engine, scopeExecutionKey } from '../Engine.js'
import type { ExecutionRecord } from '../Execution.js'
import { InMemoryExecutionStore } from '../InMemoryExecutionStore.js'
import { StaticPipelineSource } from '../PipelineSource.js'

const TASK = { projectId: 'p', repo: 'acme/subscriptions', issue: 'acme/subscriptions#1763' }
const event = (type: string, payload: Record<string, unknown> = {}): DomainEvent =>
  createEvent(type, payload, { scope: TASK, depth: 1 })

/**
 * Un agente que anota cada corrida (`<pipeline>:<status de la card en el evento>`). La primera
 * queda trabada hasta `release`: mientras tanto la task está ocupada y lo que llega espera.
 */
function recordingAgent() {
  const runs: string[] = []
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  let started!: () => void
  const running = new Promise<void>((resolve) => {
    started = resolve
  })
  const agent = new Agent(
    { id: 'worker', provider: 'rec', prompt: 'p' },
    new ProviderRegistry().register({
      id: 'rec',
      run: async (ctx) => {
        const item = (ctx.ctx.event.payload as { item?: { status?: string } }).item
        runs.push(`${ctx.ctx.pipelineId}:${item?.status ?? '-'}`)
        if (runs.length === 1) {
          started()
          await gate
        }
        return { outcome: 'success' }
      },
    }),
  )
  return { agent, runs, release, running }
}

/** El gate (`review`) ocupa la task; el e2e a pedido corre sólo con la card en Review. */
function setup(revalidate?: (event: DomainEvent<any>) => Promise<DomainEvent<any> | undefined>) {
  const worker = recordingAgent()
  const executions = new InMemoryExecutionStore()
  const closed: ExecutionRecord[] = []
  executions.observe((record) => {
    if (record.status !== 'running' && record.status !== 'paused') closed.push(record)
  })
  const engine = new Engine({
    bus: new EventBus(),
    pipelines: new StaticPipelineSource([
      new Pipeline({ id: 'review', on: ['issue.status_changed'], do: [worker.agent] }),
      new Pipeline({
        id: 'e2e-on-demand',
        on: ['issue.labeled'],
        when: [new Condition({ field: 'item.status', op: 'eq', value: 'Review' })],
        do: [worker.agent],
      }),
    ]),
    executions,
    ...(revalidate ? { revalidate } : {}),
  })
  return { engine, worker, closed }
}

const inReview = { item: { status: 'Review', labels: ['e2e-test'] } }
const movedTo = (status: string) => async (e: DomainEvent<any>) => ({
  ...e,
  payload: { ...e.payload, item: { ...(e.payload.item as object), status } },
})

describe('Engine — revalidate: una pipeline que esperó su turno vuelve a mirar los hechos', () => {
  it('no corre si lo que hizo la ejecución anterior la dejó sin efecto, y cierra diciendo por qué', async () => {
    const { engine, worker, closed } = setup(movedTo('Build'))

    const gate = engine.dispatch(event('issue.status_changed', inReview))
    await worker.running
    const labeled = engine.dispatch(event('issue.labeled', inReview))
    worker.release()
    await Promise.all([gate, labeled])

    expect(worker.runs).toEqual(['review:Review'])
    const e2e = closed.find((record) => record.pipelineId === 'e2e-on-demand')
    expect(e2e).toMatchObject({ status: 'superseded' })
    expect(e2e?.closeReason).toContain('ya no aplica al tomar su turno')
    expect(e2e?.closeReason).toContain('item.status')
  })

  it('si sigue aplicando, corre con los hechos de ahora', async () => {
    const revalidate = vi.fn(async (e: DomainEvent<any>) => ({
      ...e,
      payload: { ...e.payload, item: { status: 'Review', labels: ['e2e-test', 'reviewed'] } },
    }))
    const { engine, worker } = setup(revalidate)

    const gate = engine.dispatch(event('issue.status_changed', inReview))
    await worker.running
    const labeled = engine.dispatch(event('issue.labeled', inReview))
    worker.release()
    await Promise.all([gate, labeled])

    expect(worker.runs).toEqual(['review:Review', 'e2e-on-demand:Review'])
    expect(revalidate).toHaveBeenCalledTimes(1)
  })

  it('una que encuentra la task libre no relee nada', async () => {
    const revalidate = vi.fn(movedTo('Build'))
    const { engine, worker } = setup(revalidate)
    worker.release()

    await engine.dispatch(event('issue.labeled', inReview))

    expect(worker.runs).toEqual(['e2e-on-demand:Review'])
    expect(revalidate).not.toHaveBeenCalled()
  })

  it('si no se sabe (undefined) o la lectura falla, corre con el evento original, como antes', async () => {
    for (const revalidate of [
      async () => undefined,
      async () => {
        throw new Error('GitHub 502')
      },
    ]) {
      const { engine, worker } = setup(revalidate)
      const gate = engine.dispatch(event('issue.status_changed', inReview))
      await worker.running
      const labeled = engine.dispatch(event('issue.labeled', inReview))
      worker.release()
      await Promise.all([gate, labeled])

      expect(worker.runs).toEqual(['review:Review', 'e2e-on-demand:Review'])
    }
  })

  it('sin revalidate, como siempre: corre con lo que se decidió al llegar', async () => {
    const { engine, worker } = setup()
    const gate = engine.dispatch(event('issue.status_changed', inReview))
    await worker.running
    const labeled = engine.dispatch(event('issue.labeled', inReview))
    worker.release()
    await Promise.all([gate, labeled])

    expect(worker.runs).toEqual(['review:Review', 'e2e-on-demand:Review'])
  })
})

const status = (value: string) => new Condition({ field: 'item.status', op: 'eq', value })

describe('Engine — revalidate: los `when` de paso y la guarda de quien emitió', () => {
  /** `board` (sin agentes) decide y emite `build.requested`; `build` lo consume sin repetir la
   *  guarda. La task la ocupa `review` hasta `release`. */
  function interpreter(revalidate: (event: DomainEvent<any>) => Promise<DomainEvent<any>>) {
    const worker = recordingAgent()
    const executions = new InMemoryExecutionStore()
    const closed: ExecutionRecord[] = []
    executions.observe((record) => {
      if (record.status !== 'running' && record.status !== 'paused') closed.push(record)
    })
    const bus = new EventBus()
    const engine = new Engine({
      bus,
      pipelines: new StaticPipelineSource([
        new Pipeline({ id: 'review', on: ['issue.status_changed'], do: [worker.agent] }),
        new Pipeline({
          id: 'board',
          on: ['issue.labeled'],
          do: [
            new EmitStep({
              type: 'build.requested',
              when: [status('Build')],
              guard: [status('Build').toRow()],
              inherit: true,
              detach: true,
              payload: { reason: 'reentry' },
            }),
          ],
        }),
        new Pipeline({ id: 'build', on: ['build.requested'], do: [worker.agent] }),
      ]),
      executions,
      revalidate,
    })
    engine.start()
    return { engine, bus, worker, closed }
  }

  it('el consumidor que esperó no corre si ya no se cumple la guarda del paso que lo emitió', async () => {
    const { engine, bus, worker, closed } = interpreter(movedTo('Review'))

    const gate = engine.dispatch(event('issue.status_changed', inReview))
    await worker.running
    await bus.publish(event('issue.labeled', { item: { status: 'Build' } }))
    worker.release()
    await gate
    await vi.waitFor(() => expect(closed.some((r) => r.pipelineId === 'build')).toBe(true))

    expect(worker.runs).toEqual(['review:Review'])
    const build = closed.find((record) => record.pipelineId === 'build')
    expect(build).toMatchObject({ status: 'superseded' })
    expect(build?.closeReason).toContain('la guarda de quien lo emitió')
  })

  it('si la guarda se sigue cumpliendo, corre con los hechos de ahora y la razón heredada', async () => {
    const { engine, bus, worker } = interpreter(movedTo('Build'))

    const gate = engine.dispatch(event('issue.status_changed', inReview))
    await worker.running
    await bus.publish(event('issue.labeled', { item: { status: 'Build' } }))
    worker.release()
    await gate
    await vi.waitFor(() => expect(worker.runs).toEqual(['review:Review', 'build:Build']))
  })

  it('una pipeline cuyos pasos ya no corren con los hechos de ahora cierra superseded (no corre vacía)', async () => {
    const worker = recordingAgent()
    const executions = new InMemoryExecutionStore()
    const closed: ExecutionRecord[] = []
    executions.observe((record) => {
      if (record.status !== 'running' && record.status !== 'paused') closed.push(record)
    })
    const engine = new Engine({
      bus: new EventBus(),
      pipelines: new StaticPipelineSource([
        new Pipeline({ id: 'review', on: ['issue.status_changed'], do: [worker.agent] }),
        new Pipeline({
          id: 'lane',
          on: ['issue.labeled'],
          firstMatch: true,
          do: [
            new Agent(
              { id: 'reviewer', provider: 'rec', prompt: 'p', when: [status('Review')] },
              new ProviderRegistry().register({ id: 'rec', run: async () => ({}) as never }),
            ),
          ],
        }),
      ]),
      executions,
      revalidate: movedTo('Build'),
    })

    const gate = engine.dispatch(event('issue.status_changed', inReview))
    await worker.running
    const labeled = engine.dispatch(event('issue.labeled', inReview))
    worker.release()
    await Promise.all([gate, labeled])

    const lane = closed.find((record) => record.pipelineId === 'lane')
    expect(lane).toMatchObject({ status: 'superseded' })
    expect(lane?.closeReason).toContain('ningún paso corre')
  })

  /** Una pipeline con un agente que corre con la card en Review, sobre `issue.labeled`. */
  function lane(revalidate: (event: DomainEvent<any>) => Promise<DomainEvent<any>>) {
    const runs: string[] = []
    const executions = new InMemoryExecutionStore()
    const closed: ExecutionRecord[] = []
    executions.observe((record) => {
      if (record.status !== 'running' && record.status !== 'paused') closed.push(record)
    })
    const engine = new Engine({
      bus: new EventBus(),
      pipelines: new StaticPipelineSource([
        new Pipeline({
          id: 'lane',
          on: ['issue.labeled'],
          do: [
            new Agent(
              { id: 'worker', provider: 'rec', prompt: 'p', when: [status('Review')] },
              new ProviderRegistry().register({
                id: 'rec',
                run: async (ctx) => {
                  runs.push(`${ctx.ctx.pipelineId}:ran`)
                  return { outcome: 'success' }
                },
              }),
            ),
          ],
        }),
      ]),
      executions,
      revalidate,
    })
    return { engine, runs, closed }
  }

  it('sin guarda y con la task libre no cambia: corre con lo que se decidió al llegar, sin releer', async () => {
    const revalidate = vi.fn(movedTo('Build'))
    const { engine, runs } = lane(revalidate)
    await engine.dispatch(createEvent('issue.labeled', inReview, { scope: TASK, depth: 1 }))
    expect(runs).toEqual(['lane:ran'])
    expect(revalidate).not.toHaveBeenCalled()
  })

  it('con guarda se revalida aunque la task esté libre: el que emitió tardó y la card ya pasó a Done', async () => {
    // Codi tardó en triar: emitió con la card en Review, pero cuando el pedido llega ya está en Done.
    const revalidate = vi.fn(movedTo('Done'))
    const { engine, runs, closed } = lane(revalidate)
    await engine.dispatch(
      createEvent('issue.labeled', inReview, {
        scope: TASK,
        depth: 1,
        guard: [status('Review').toRow()],
      }),
    )
    expect(revalidate).toHaveBeenCalledTimes(1)
    expect(runs).toEqual([])
    expect(closed[0]).toMatchObject({ pipelineId: 'lane', status: 'superseded' })
    expect(closed[0]?.closeReason).toContain('ya no aplica al correr')
    expect(closed[0]?.closeReason).toContain('la guarda de quien lo emitió')
  })

  it('con guarda que se sigue cumpliendo, corre con los hechos de ahora', async () => {
    const revalidate = vi.fn(movedTo('Review'))
    const { engine, runs } = lane(revalidate)
    await engine.dispatch(
      createEvent('issue.labeled', inReview, {
        scope: TASK,
        depth: 1,
        guard: [status('Review').toRow()],
      }),
    )
    expect(revalidate).toHaveBeenCalledTimes(1)
    expect(runs).toEqual(['lane:ran'])
  })

  it('un emit desacoplado desde una ejecución de la misma task no anida: el consumidor espera y puede pausar', async () => {
    const worker = recordingAgent()
    const executions = new InMemoryExecutionStore()
    const engine = new Engine({
      bus: new EventBus(),
      pipelines: new StaticPipelineSource([
        new Pipeline({
          id: 'triage',
          on: ['issue.status_changed'],
          do: [
            worker.agent,
            new EmitStep({ type: 'change.requested', inherit: true, detach: true }),
          ],
        }),
        new Pipeline({
          id: 'feedback',
          on: ['change.requested'],
          do: [
            worker.agent,
            new PauseAction({ id: 'wait-ci', branches: { green: { on: ['ci.done'] } } }),
          ],
        }),
      ]),
      executions,
    })
    engine.start()

    const run = engine.dispatch(event('issue.status_changed', inReview))
    await worker.running
    worker.release()
    await run

    await vi.waitFor(() => expect(executions.current(TASK_KEY)?.status).toBe('paused'))
    expect(worker.runs).toEqual(['triage:Review', 'feedback:Review'])
  })
})

const TASK_KEY = scopeExecutionKey(event('x')) as string
