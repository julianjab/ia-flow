import { describe, expect, it, vi } from 'vitest'
import { createEvent, type DomainEvent } from '../../../events/DomainEvent.js'
import { EventBus } from '../../../events/EventBus.js'
import type { ExecutionHandle, PipelineExecutionContext } from '../../Runnable.js'
import { EmitStep } from '../EmitStep.js'

const TASK = { owner: 'acme', repo: 'api', number: 7, item: { status: 'Build' } }

function makeCtx(
  payload: Record<string, unknown> = TASK,
  bus = new EventBus(),
  execution?: Partial<ExecutionHandle>,
): PipelineExecutionContext {
  return {
    event: createEvent('issue.status_changed', payload, {
      depth: 1,
      scope: { issue: 'acme/api#7' },
      executionId: 'exec-parent',
    }),
    steps: {},
    bus,
    pipelineId: 'board',
    ...(execution ? { execution: execution as ExecutionHandle } : {}),
  }
}

describe('EmitStep', () => {
  it('sin inherit, el derivado sólo hereda los campos de la task', async () => {
    const event = (await new EmitStep({
      type: 'build.requested',
      payload: { reason: 'arrival' },
    }).run(makeCtx({ ...TASK, sender: 'octocat', from: 'Refined' }))) as DomainEvent

    expect(event.payload).toEqual({ ...TASK, reason: 'arrival' })
  })

  it('inherit: el payload entero del padre, con el propio encima', async () => {
    const event = (await new EmitStep({
      type: 'build.requested',
      inherit: true,
      payload: { reason: 'reentry', from: 'x' },
    }).run(makeCtx({ ...TASK, sender: 'octocat', from: 'Review' }))) as DomainEvent

    expect(event.payload).toEqual({ ...TASK, sender: 'octocat', from: 'x', reason: 'reentry' })
  })

  it('inherit rehace el espejo `event.payload` con lo nuevo', async () => {
    const parent = { ...TASK, sender: 'octocat' }
    const event = (await new EmitStep({
      type: 'build.requested',
      inherit: true,
      payload: { reason: 'reentry' },
    }).run(makeCtx({ ...parent, event: { payload: parent } }))) as DomainEvent<any>

    expect(event.payload.reason).toBe('reentry')
    expect(event.payload.event.payload).toEqual({ ...parent, reason: 'reentry' })
  })

  it('sin detach espera lo que dispara y nace en la ejecución de la corrida', async () => {
    const bus = new EventBus()
    let finished = false
    bus.subscribe('build.requested', async () => {
      await new Promise((resolve) => setTimeout(resolve, 5))
      finished = true
    })

    const event = (await new EmitStep({ type: 'build.requested' }).run(
      makeCtx(TASK, bus, { id: 'exec-1' }),
    )) as DomainEvent

    expect(finished).toBe(true)
    expect(event.executionId).toBe('exec-1')
  })

  it('detach: publica y sigue, sin la ejecución de la corrida ni la del padre', async () => {
    const bus = new EventBus()
    let release!: () => void
    const handled = vi.fn(() => new Promise<void>((resolve) => (release = resolve)))
    bus.subscribe('build.requested', handled)

    const event = (await new EmitStep({ type: 'build.requested', detach: true }).run(
      makeCtx(TASK, bus, { id: 'exec-1' }),
    )) as DomainEvent

    expect(event.executionId).toBeUndefined()
    await vi.waitFor(() => expect(handled).toHaveBeenCalledTimes(1))
    release()
  })

  it('detach: un error de lo que dispara no tumba el paso', async () => {
    const bus = new EventBus()
    bus.subscribe('build.requested', () => {
      throw new Error('el consumidor falló')
    })

    await expect(
      new EmitStep({ type: 'build.requested', detach: true }).run(makeCtx(TASK, bus)),
    ).resolves.toMatchObject({ type: 'build.requested' })
  })

  it('guard viaja en el evento, y un derivado de él no la hereda', async () => {
    const guard = [{ field: 'item.status', op: 'eq' as const, value: 'Build' }]
    const event = (await new EmitStep({ type: 'build.requested', guard }).run(
      makeCtx(),
    )) as DomainEvent

    expect(event.guard).toEqual(guard)
    const child = (await new EmitStep({ type: 'agent.done' }).run({
      ...makeCtx(),
      event,
    })) as DomainEvent
    expect(child.guard).toBeUndefined()
  })
})
