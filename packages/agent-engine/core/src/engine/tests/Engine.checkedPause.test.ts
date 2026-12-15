import { describe, expect, it } from 'vitest'
import { Agent } from '../../agent/Agent.js'
import { ProviderRegistry } from '../../agent/Provider.js'
import { Condition } from '../../condition/Condition.js'
import { createEvent, type DomainEvent } from '../../events/DomainEvent.js'
import { EventBus } from '../../events/EventBus.js'
import { FunctionAction } from '../../pipeline/actions/FunctionAction.js'
import type { Pause } from '../../pipeline/actions/Pause.js'
import { PauseAction, type PauseActionProps } from '../../pipeline/actions/PauseAction.js'
import { ParallelGroup } from '../../pipeline/ParallelGroup.js'
import { Pipeline } from '../../pipeline/Pipeline.js'
import { Engine, scopeExecutionKey } from '../Engine.js'
import { InMemoryExecutionStore } from '../InMemoryExecutionStore.js'
import { StaticPipelineSource } from '../PipelineSource.js'

const TASK = { projectId: 'p', issue: 7 }
const event = (type: string, payload: Record<string, unknown> = {}): DomainEvent =>
  createEvent(type, payload, { scope: TASK })
const KEY = scopeExecutionKey(event('x')) as string

const action = (id: string, ran: string[]) =>
  new FunctionAction({ id, fn: (ctx) => ran.push(`${id}:${ctx.event.type}`) })

/** El CI que ve el sondeo: lo cambia el test. `undefined` = todavía corre. */
function ciProbe() {
  const state: { verdict?: string | Error; sha: string; calls: number } = { sha: 'a1', calls: 0 }
  const check = new FunctionAction({
    id: 'pr_ci',
    fn: () => {
      state.calls++
      if (state.verdict instanceof Error) throw state.verdict
      return { sha: state.sha, ...(state.verdict ? { branch: state.verdict } : {}) }
    },
  })
  return { state, check }
}

const finished = (conclusion: string) => event('check_suite', { action: 'completed', conclusion })

function waitCi(ran: string[], check: FunctionAction, extra: Partial<PauseActionProps> = {}) {
  const on = ['check_suite']
  const when = [new Condition({ field: 'action', op: 'eq', value: 'completed' })]
  return new PauseAction({
    id: 'wait-ci',
    check,
    branches: {
      green: { on, when, to: action('slack-review', ran) },
      red: { on, when, to: action('ci-red-note', ran) },
    },
    timeout: { afterMs: 60_000, to: action('expired-note', ran) },
    ...extra,
  })
}

/** Un agente que elige `done` siempre: su `done` lleva a la espera del CI. */
function reviewer(ran: string[], to: unknown) {
  return new Agent(
    { id: 'reviewer', provider: 'done', prompt: 'p', routes: { done: { to: to as never } } },
    new ProviderRegistry().register({
      id: 'done',
      run: async (ctx) => {
        ran.push(`reviewer:${ctx.ctx.event.type}`)
        await ctx.tools.find((tool) => tool.name === 'submit_done')?.handler({})
        return { outcome: 'success' }
      },
    }),
  )
}

function engineWith(pipelines: Pipeline[]) {
  const store = new InMemoryExecutionStore()
  const engine = new Engine({
    bus: new EventBus(),
    pipelines: new StaticPipelineSource(pipelines),
    executions: store,
  })
  return { engine, store }
}

function reviewGate() {
  const ran: string[] = []
  const { state, check } = ciProbe()
  const review = new Pipeline({
    id: 'review',
    on: ['review'],
    do: [reviewer(ran, waitCi(ran, check))],
  })
  return { ran, state, ...engineWith([review]) }
}

describe('a pause with a check', () => {
  it('CI already green before the pause is armed: follows green right away, never pauses', async () => {
    const { engine, store, ran, state } = reviewGate()
    state.verdict = 'green'

    expect(await engine.dispatch(event('review'))).toBe('dispatched')
    expect(ran).toEqual(['reviewer:review', 'slack-review:review'])
    expect(store.current(KEY)).toBeUndefined()
    expect(state.calls).toBe(1)
  })

  it('CI already red before the pause is armed: follows red right away', async () => {
    const { engine, store, ran, state } = reviewGate()
    state.verdict = 'red'

    await engine.dispatch(event('review'))
    expect(ran).toEqual(['reviewer:review', 'ci-red-note:review'])
    expect(store.current(KEY)).toBeUndefined()
  })

  it('CI running: pauses; each finished suite checks again, and it follows green only when the check says so', async () => {
    const { engine, store, ran, state } = reviewGate()
    await engine.dispatch(event('review'))
    const execution = store.current(KEY)
    expect(execution?.status).toBe('paused')
    const expiresAt = execution?.pausedOn?.expiresAt

    // Una suite terminó pero otra sigue corriendo: vuelve a esperar, con el MISMO vencimiento.
    expect(await engine.dispatch(finished('success'))).toBe('resumed')
    expect(store.current(KEY)?.status).toBe('paused')
    expect(store.current(KEY)?.pausedOn?.expiresAt).toBe(expiresAt)
    expect(ran).toEqual(['reviewer:review'])

    state.verdict = 'green'
    expect(await engine.dispatch(finished('success'))).toBe('resumed')
    expect(ran).toEqual(['reviewer:review', 'slack-review:check_suite'])
    expect(store.current(KEY)).toBeUndefined()
    expect(state.calls).toBe(3)
  })

  it('a push during the gate: the old head is green but the check reads the new head, still running', async () => {
    const { engine, store, ran, state } = reviewGate()
    // El evento que arrancó el gate es viejo: su head (a1) ya estaba verde. El sondeo lee el PR
    // ahora, y el head actual (b2) recién arrancó su CI.
    state.sha = 'b2'
    await engine.dispatch(event('review', { task: { pr: { headSha: 'a1' } } }))
    expect(store.current(KEY)?.status).toBe('paused')
    // Termina la suite vieja (verde): despierta, mira el head actual y sigue esperando.
    await engine.dispatch(finished('success'))
    expect(store.current(KEY)?.status).toBe('paused')
    expect(ran).toEqual(['reviewer:review'])

    state.verdict = 'green'
    await engine.dispatch(finished('success'))
    expect(ran).toEqual(['reviewer:review', 'slack-review:check_suite'])
  })

  it('an event its branches do not take (a suite that only started) does not check', async () => {
    const { engine, store, state } = reviewGate()
    await engine.dispatch(event('review'))
    expect(await engine.dispatch(event('check_suite', { action: 'requested' }))).toBe('skipped')
    expect(state.calls).toBe(1)
    expect(store.current(KEY)?.status).toBe('paused')
  })

  it('expires: checks once more — a CI that finished goes by its branch, one still running by timeout', async () => {
    const finishedLate = reviewGate()
    await finishedLate.engine.dispatch(event('review'))
    finishedLate.state.verdict = 'green'
    finishedLate.engine.tick(Date.now() + 120_000)
    await expect.poll(() => finishedLate.ran).toContain('slack-review:execution.expired')

    const stillRunning = reviewGate()
    await stillRunning.engine.dispatch(event('review'))
    stillRunning.engine.tick(Date.now() + 120_000)
    await expect.poll(() => stillRunning.ran).toContain('expired-note:execution.expired')
    expect(stillRunning.ran).not.toContain('slack-review:execution.expired')
  })

  it('a check that throws (GitHub down) keeps it waiting instead of failing the run', async () => {
    const { engine, store, ran, state } = reviewGate()
    state.verdict = new Error('502')
    await engine.dispatch(event('review'))
    expect(store.current(KEY)?.status).toBe('paused')

    state.verdict = 'green'
    await engine.dispatch(finished('success'))
    expect(ran).toEqual(['reviewer:review', 'slack-review:check_suite'])
  })

  it('leaves the branch and what the check saw in steps.<pause>, and goes on with do[]', async () => {
    const ran: string[] = []
    const { state, check } = ciProbe()
    state.verdict = 'green'
    let seen: unknown
    const gate = new Pipeline({
      id: 'gate',
      on: ['review'],
      do: [
        waitCi(ran, check),
        new FunctionAction({ id: 'after', fn: (ctx) => (seen = ctx.steps['wait-ci']) }),
      ],
    })
    await engineWith([gate]).engine.dispatch(event('review'))
    expect(ran).toEqual(['slack-review:review'])
    expect(seen).toEqual({ branch: 'green', check: { sha: 'a1', branch: 'green' } })
  })

  it('a check that names a branch the pause does not have fails the step', async () => {
    const pause = new PauseAction({
      id: 'p',
      check: new FunctionAction({ id: 'c', fn: () => 'purple' }),
      branches: { green: { on: ['x'] } },
    })
    await expect(pause.run({ event: event('x') } as never)).rejects.toThrow(/"purple"/)
  })

  it('without a check, nothing changes: it pauses even if the world already moved on', async () => {
    const pause = await new PauseAction({ id: 'p', branches: { green: { on: ['x'] } } }).run({
      event: event('x'),
    } as never)
    expect((pause as Pause).pauseId).toBe('p')
  })

  it('can be the last target of a parallel group exit (passed)', async () => {
    const ran: string[] = []
    const { state, check } = ciProbe()
    const member = (id: string) =>
      new Agent(
        { id, provider: id, prompt: 'p', routes: { approved: {} } },
        new ProviderRegistry().register({
          id,
          run: async (ctx) => {
            await ctx.tools.find((tool) => tool.name === 'submit_approved')?.handler({})
            return { outcome: 'success' }
          },
        }),
      )
    const group = new ParallelGroup({
      id: 'gate',
      members: [member('reviewer'), member('e2e')],
      until: { all: ['approved'] },
      routes: { passed: { to: waitCi(ran, check) } },
    })
    const { engine, store } = engineWith([
      new Pipeline({ id: 'review', on: ['review'], do: [group] }),
    ])

    await engine.dispatch(event('review'))
    expect(store.current(KEY)?.status).toBe('paused')
    state.verdict = 'green'
    await engine.dispatch(finished('success'))
    expect(ran).toEqual(['slack-review:check_suite'])
    expect(store.current(KEY)).toBeUndefined()
  })
})
