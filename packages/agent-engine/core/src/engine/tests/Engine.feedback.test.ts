import { describe, expect, it } from 'vitest'
import { Agent } from '../../agent/Agent.js'
import { ProviderRegistry, type ProviderRunContext } from '../../agent/Provider.js'
import { Condition } from '../../condition/Condition.js'
import { createEvent, type DomainEvent } from '../../events/DomainEvent.js'
import { EventBus } from '../../events/EventBus.js'
import { type IfRunning, Pipeline } from '../../pipeline/Pipeline.js'
import { Engine } from '../Engine.js'
import type { DroppedEvent, EventFeedback } from '../EventFeedback.js'
import { InMemoryExecutionStore } from '../InMemoryExecutionStore.js'
import { StaticPipelineSource } from '../PipelineSource.js'

const TASK = { projectId: 'p', repo: 'acme/app', issue: 7 }
const event = (type: string, payload: Record<string, unknown> = {}): DomainEvent =>
  createEvent(type, payload, { scope: TASK, depth: 1 })

/** Un agente cuya primera corrida queda trabada hasta `release`: mientras, la task está ocupada. */
function heldAgent(injects: string[] = []) {
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  let started!: () => void
  const running = new Promise<void>((resolve) => {
    started = resolve
  })
  const runs: string[] = []
  const registry = new ProviderRegistry().register({
    id: 'fake',
    run: async (ctx: ProviderRunContext) => {
      runs.push(ctx.ctx.pipelineId)
      if (runs.length === 1) {
        started()
        await gate
        await ctx.inbox?.()
      }
      return { outcome: 'success' }
    },
  })
  const agent = new Agent(
    {
      id: 'worker',
      provider: 'fake',
      prompt: 'p',
      ...(injects.length > 0 ? { injects: [{ on: injects }] } : {}),
    },
    registry,
  )
  return { agent, release, running, runs }
}

const rule = (id: string, on: string, agent: Agent, ifRunning?: IfRunning, inReview = false) =>
  new Pipeline({
    id,
    on: [on],
    do: [agent],
    ...(ifRunning ? { ifRunning } : {}),
    ...(inReview
      ? { when: [new Condition({ field: 'item.status', op: 'eq', value: 'Review' })] }
      : {}),
  })

function engineWith(
  pipelines: Pipeline[],
  extra: { feedback?: EventFeedback; revalidate?: (e: DomainEvent<any>) => Promise<any> } = {},
) {
  const dropped: DroppedEvent[] = []
  const engine = new Engine({
    bus: new EventBus(),
    pipelines: new StaticPipelineSource(pipelines),
    executions: new InMemoryExecutionStore(),
    feedback: extra.feedback ?? { dropped: (drop) => dropped.push(drop) },
    ...(extra.revalidate ? { revalidate: extra.revalidate } : {}),
  })
  return { engine, dropped }
}

describe('Engine — feedback.dropped: un evento que ninguna pipeline con agentes atiende', () => {
  it('avisa una vez cuando la única regla lo descarta por `ifRunning: skip`', async () => {
    const worker = heldAgent()
    const { engine, dropped } = engineWith([
      rule('build', 'build', worker.agent),
      rule('comment', 'issue_comment', worker.agent, 'skip'),
    ])
    const build = engine.dispatch(event('build'))
    await worker.running

    const comment = event('issue_comment', { body: 'hola' })
    await engine.dispatch(comment)

    expect(dropped).toHaveLength(1)
    expect(dropped[0]).toMatchObject({ event: comment, reason: 'skipped', pipelineId: 'comment' })
    expect(dropped[0]?.executionId).toBeDefined()
    expect(dropped[0]?.detail).toContain('ifRunning: skip')
    worker.release()
    await build
  })

  it('no avisa si otra regla con agentes lo va a correr (espera su turno)', async () => {
    const worker = heldAgent()
    const { engine, dropped } = engineWith([
      rule('build', 'build', worker.agent),
      rule('skipper', 'issue_comment', worker.agent, 'skip'),
      rule('waiter', 'issue_comment', worker.agent, 'wait'),
    ])
    const build = engine.dispatch(event('build'))
    await worker.running
    const comment = engine.dispatch(event('issue_comment'))
    worker.release()
    await Promise.all([build, comment])

    expect(worker.runs).toEqual(['build', 'waiter'])
    expect(dropped).toEqual([])
  })

  it('no avisa si el paso activo lo recibe (`injects`), aunque la regla diga skip', async () => {
    const worker = heldAgent(['issue_comment'])
    const { engine, dropped } = engineWith([
      rule('build', 'build', worker.agent),
      rule('comment', 'issue_comment', worker.agent, 'skip'),
    ])
    const build = engine.dispatch(event('build'))
    await worker.running
    expect(await engine.dispatch(event('issue_comment'))).toBe('injected')
    worker.release()
    await build

    expect(dropped).toEqual([])
  })

  it('con la task libre corre y no avisa nada', async () => {
    const worker = heldAgent()
    worker.release()
    const { engine, dropped } = engineWith([rule('comment', 'issue_comment', worker.agent, 'skip')])
    await engine.dispatch(event('issue_comment'))

    expect(worker.runs).toEqual(['comment'])
    expect(dropped).toEqual([])
  })

  it('avisa `superseded` cuando la regla esperó y al revalidar ya no aplicaba', async () => {
    const worker = heldAgent()
    const movedToBuild = async (e: DomainEvent<any>) => ({
      ...e,
      payload: { ...e.payload, item: { status: 'Build' } },
    })
    const { engine, dropped } = engineWith(
      [
        rule('build', 'build', worker.agent),
        rule('e2e', 'issue_comment', worker.agent, 'wait', true),
      ],
      { revalidate: movedToBuild },
    )
    const build = engine.dispatch(event('build'))
    await worker.running
    const comment = event('issue_comment', { item: { status: 'Review' } })
    const pending = engine.dispatch(comment)
    // Mientras espera su turno, todavía no se sabe.
    expect(dropped).toEqual([])
    worker.release()
    await Promise.all([build, pending])

    expect(worker.runs).toEqual(['build'])
    expect(dropped).toHaveLength(1)
    expect(dropped[0]).toMatchObject({ event: comment, reason: 'superseded', pipelineId: 'e2e' })
    expect(dropped[0]?.detail).toContain('ya no aplica al tomar su turno')
    expect(dropped[0]?.current?.payload).toMatchObject({ item: { status: 'Build' } })
  })

  it('una `dropped` que tira no corta el despacho', async () => {
    const worker = heldAgent()
    const { engine } = engineWith(
      [
        rule('build', 'build', worker.agent),
        rule('comment', 'issue_comment', worker.agent, 'skip'),
      ],
      {
        feedback: {
          dropped: () => {
            throw new Error('slack caído')
          },
        },
      },
    )
    const build = engine.dispatch(event('build'))
    await worker.running
    await expect(engine.dispatch(event('issue_comment'))).resolves.toBe('skipped')
    worker.release()
    await build
  })
})
