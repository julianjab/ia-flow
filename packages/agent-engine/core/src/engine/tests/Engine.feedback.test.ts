import { describe, expect, it } from 'vitest'
import { Agent } from '../../agent/Agent.js'
import { ProviderRegistry, type ProviderRunContext } from '../../agent/Provider.js'
import { Condition } from '../../condition/Condition.js'
import { createEvent, type DomainEvent } from '../../events/DomainEvent.js'
import { EventBus } from '../../events/EventBus.js'
import { type IfRunning, Pipeline } from '../../pipeline/Pipeline.js'
import { Engine } from '../Engine.js'
import type { DroppedEvent, EventFeedback, InjectedEvent, QueuedEvent } from '../EventFeedback.js'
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

describe('Engine — feedback.injected / queued / started: el acuse', () => {
  function acks() {
    const seen: string[] = []
    const injected: InjectedEvent[] = []
    const queued: QueuedEvent[] = []
    const feedback: EventFeedback = {
      injected: (ack) => {
        injected.push(ack)
        seen.push(`injected:${ack.event.type}`)
      },
      queued: (ack) => {
        queued.push(ack)
        seen.push(`queued:${ack.event.type}:${ack.pipelineId}`)
      },
      started: (ack) => seen.push(`started:${ack.event.type}:${ack.pipelineId}`),
      dropped: (drop) => seen.push(`dropped:${drop.event.type}`),
    }
    return { feedback, seen, injected, queued }
  }

  it('avisa `injected` con la ejecución y el agente que lo recibió', async () => {
    const worker = heldAgent(['issue_comment'])
    const { feedback, seen, injected } = acks()
    const { engine } = engineWith([rule('build', 'build', worker.agent)], { feedback })
    const build = engine.dispatch(event('build'))
    await worker.running
    await engine.dispatch(event('issue_comment'))
    worker.release()
    await build

    expect(seen).toEqual(['injected:issue_comment'])
    expect(injected[0]).toMatchObject({ stepId: 'worker' })
    expect(injected[0]?.executionId).toBeDefined()
  })

  it('avisa `queued` una vez aunque esperen dos reglas, y `started` cuando la primera arranca', async () => {
    const worker = heldAgent()
    const { feedback, seen, queued } = acks()
    const { engine } = engineWith(
      [
        rule('build', 'build', worker.agent),
        rule('reply', 'issue_comment', worker.agent, 'wait'),
        rule('triage', 'issue_comment', worker.agent, 'wait'),
      ],
      { feedback },
    )
    const build = engine.dispatch(event('build'))
    await worker.running
    const comment = engine.dispatch(event('issue_comment'))
    // Avisa apenas se resuelve, sin esperar a que la task se libere.
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(seen).toEqual(['queued:issue_comment:reply'])
    expect(queued[0]?.executionId).toBeDefined()
    worker.release()
    await Promise.all([build, comment])

    expect(seen).toEqual(['queued:issue_comment:reply', 'started:issue_comment:reply'])
  })

  it('con `ifQueued: merge`, los que se suman al que espera también pasan a `started`', async () => {
    const worker = heldAgent()
    const { feedback, seen } = acks()
    const { engine } = engineWith(
      [
        rule('build', 'build', worker.agent),
        new Pipeline({
          id: 'reply',
          on: ['issue_comment'],
          do: [worker.agent],
          ifRunning: 'wait',
          ifQueued: 'merge',
        }),
      ],
      { feedback },
    )
    const build = engine.dispatch(event('build'))
    await worker.running
    const first = engine.dispatch(event('issue_comment', { body: 'uno' }))
    const second = engine.dispatch(event('issue_comment', { body: 'dos' }))
    worker.release()
    await Promise.all([build, first, second])

    expect(seen).toEqual([
      'queued:issue_comment:reply',
      'queued:issue_comment:reply',
      'started:issue_comment:reply',
      'started:issue_comment:reply',
    ])
    expect(worker.runs).toEqual(['build', 'reply'])
  })

  it('con la task libre no hay acuse: corre en el acto', async () => {
    const worker = heldAgent()
    worker.release()
    const { feedback, seen } = acks()
    const { engine } = engineWith([rule('reply', 'issue_comment', worker.agent)], { feedback })
    await engine.dispatch(event('issue_comment'))

    expect(seen).toEqual([])
  })

  it('en cola y al revalidar ya no aplica: `queued` y después `dropped`, nunca `started`', async () => {
    const worker = heldAgent()
    const { feedback, seen } = acks()
    const { engine } = engineWith(
      [
        rule('build', 'build', worker.agent),
        rule('e2e', 'issue_comment', worker.agent, 'wait', true),
      ],
      {
        feedback,
        revalidate: async (e) => ({ ...e, payload: { ...e.payload, item: { status: 'Build' } } }),
      },
    )
    const build = engine.dispatch(event('build'))
    await worker.running
    const comment = engine.dispatch(event('issue_comment', { item: { status: 'Review' } }))
    worker.release()
    await Promise.all([build, comment])

    expect(seen).toEqual(['queued:issue_comment:e2e', 'dropped:issue_comment'])
  })
})
