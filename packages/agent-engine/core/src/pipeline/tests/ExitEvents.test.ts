import { describe, expect, it } from 'vitest'
import { createEvent, type DomainEvent } from '../../events/DomainEvent.js'
import { EventBus } from '../../events/EventBus.js'
import type { ResolvedExit } from '../../routing/ExitRoutes.js'
import { FunctionAction } from '../actions/FunctionAction.js'
import {
  agentEventType,
  EXHAUSTED,
  ExitEvents,
  exhaustedEventType,
  FAILED_EXIT,
  INTERRUPTED_EXIT,
  RESERVED_AGENT_EXITS,
} from '../ExitEvents.js'
import { MaxRuns } from '../MaxRuns.js'
import type { PipelineExecutionContext, StepKind } from '../Runnable.js'

/** Un paso que se hace pasar por agente: lo único que `ExitEvents` mira es `kind` e `id`. */
class FakeAgent extends FunctionAction {
  override get kind(): StepKind {
    return 'agent'
  }
}

const agent = new FakeAgent({ id: 'dev', fn: () => undefined })
const action = new FunctionAction({ id: 'notify', fn: () => undefined })

function context(bus = new EventBus(), execution?: string): PipelineExecutionContext {
  const event = createEvent('issue.status_changed', { to: 'Build' }, { scope: { issue: 7 } })
  return {
    event,
    steps: {},
    bus,
    pipelineId: 'build',
    ...(execution ? { execution: { id: execution } as never } : {}),
  }
}

function listen(bus: EventBus): DomainEvent[] {
  const seen: DomainEvent[] = []
  bus.subscribe('*', (event) => void seen.push(event))
  return seen
}

const exit = (name: string, origin: ResolvedExit['origin']): ResolvedExit => ({
  name,
  targets: [],
  report: null,
  origin,
  reportOrigin: null,
})

describe('ExitEvents', () => {
  it('nombra los eventos: agent.<id>.<salida> y pipeline.<id>.exhausted', () => {
    expect(agentEventType('dev', 'done')).toBe('agent.dev.done')
    expect(exhaustedEventType('build')).toBe(`pipeline.build.${EXHAUSTED}`)
    expect(RESERVED_AGENT_EXITS).toEqual([FAILED_EXIT, INTERRUPTED_EXIT])
  })

  it('la salida de un agente: derivado del evento de la corrida, con su ejecución y claimed', async () => {
    const bus = new EventBus()
    const seen = listen(bus)
    const ctx = context(bus, 'exec-1')
    const output = { output: { outcome: 'success', summary: 'listo el endpoint' } }
    const payload = { report: { body: 'hecho' }, move: { to: 'Review' } }

    await new ExitEvents('build').exit(agent, output, exit('done', 'step'), payload, ctx)
    await new ExitEvents('build').exit(agent, { output: {} }, exit('done', 'agent'), {}, ctx)

    expect(seen.map((e) => e.type)).toEqual(['agent.dev.done', 'agent.dev.done'])
    const [claimed, unclaimed] = seen
    expect(claimed?.payload).toEqual({
      pipeline: 'build',
      execution: 'exec-1',
      agent: 'dev',
      exit: 'done',
      payload,
      summary: 'listo el endpoint',
      claimed: true,
    })
    expect(unclaimed?.payload).toMatchObject({ claimed: false, payload: {} })
    expect(unclaimed?.payload).not.toHaveProperty('summary')
    expect(claimed).toMatchObject({
      parentId: ctx.event.id,
      depth: 1,
      scope: { issue: 7 },
      executionId: 'exec-1',
    })
  })

  it('failed e interrupted llevan el error o la interrupción; exhausted el tope y el contador', async () => {
    const bus = new EventBus()
    const seen = listen(bus)
    const ctx = context(bus)
    const events = new ExitEvents('build')

    await events.failed(agent, new Error('se cayó staging'), 'onError', 'project', ctx)
    await events.failed(agent, new Error('sin cubrir'), null, null, ctx)
    const interruption = {
      by: 'review',
      event: 'issue.status_changed',
      reason: 'llegó otro evento',
      agent: 'dev',
      progress: 'a mitad',
    }
    await events.interrupted(agent, interruption, 'agent', ctx)
    const maxRuns = new MaxRuns('build', { max: 3, counter: 'loop', onExhausted: [action] })
    await events.exhausted(maxRuns, ctx)

    expect(seen.map((e) => e.type)).toEqual([
      'agent.dev.failed',
      'agent.dev.failed',
      'agent.dev.interrupted',
      'pipeline.build.exhausted',
    ])
    expect(seen[0]?.payload).toEqual({
      pipeline: 'build',
      agent: 'dev',
      exit: 'failed',
      error: 'se cayó staging',
      handledBy: 'onError',
      origin: 'project',
    })
    expect(seen[1]?.payload).toMatchObject({ handledBy: null, origin: null })
    expect(seen[2]?.payload).toEqual({
      pipeline: 'build',
      agent: 'dev',
      exit: 'interrupted',
      interruption,
      origin: 'agent',
    })
    expect(seen[3]?.payload).toEqual({
      pipeline: 'build',
      counter: 'loop',
      max: 3,
      trigger: { type: 'issue.status_changed', payload: { to: 'Build' } },
    })
    expect(seen.every((e) => e.executionId === undefined)).toBe(true)
  })

  it('sólo publica por agentes: una acción, un grupo o un miembro no son "cómo terminó un agente"', async () => {
    const bus = new EventBus()
    const seen = listen(bus)
    const ctx = context(bus)
    const events = new ExitEvents('build')
    await events.exit(action, {}, exit('done', 'agent'), {}, ctx)
    await events.failed(action, new Error('x'), null, null, ctx)
    await events.interrupted(
      action,
      { by: '', event: '', reason: '', agent: '', progress: '' },
      null,
      ctx,
    )
    expect(seen).toEqual([])
  })

  it('un suscriptor que falla no tumba la corrida: el agente ya terminó', async () => {
    const bus = new EventBus()
    bus.subscribe('*', () => {
      throw new Error('el log de eventos está caído')
    })
    const ctx = context(bus)
    await expect(
      new ExitEvents('build').exit(agent, {}, exit('done', 'agent'), {}, ctx),
    ).resolves.toBeUndefined()
  })
})
