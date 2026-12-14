import { describe, expect, it } from 'vitest'
import { Agent } from '../../agent/Agent.js'
import { ProviderRegistry } from '../../agent/Provider.js'
import { Condition } from '../../condition/Condition.js'
import { createEvent, type DomainEvent } from '../../events/DomainEvent.js'
import { EventBus } from '../../events/EventBus.js'
import { FunctionAction } from '../../pipeline/actions/FunctionAction.js'
import { PauseAction } from '../../pipeline/actions/PauseAction.js'
import { Pipeline } from '../../pipeline/Pipeline.js'
import { Engine, scopeExecutionKey } from '../Engine.js'
import { InMemoryExecutionStore } from '../InMemoryExecutionStore.js'
import type { PipelineSource } from '../PipelineSource.js'
import { StaticPipelineSource } from '../PipelineSource.js'

const TASK = { projectId: 'p', issue: 7 }
const event = (type: string, payload: Record<string, unknown> = {}): DomainEvent =>
  createEvent(type, payload, { scope: TASK })
const KEY = scopeExecutionKey(event('x')) as string

const action = (id: string, ran: string[]) =>
  new FunctionAction({ id, fn: (ctx) => ran.push(`${id}:${ctx.event.type}`) })
const pipeline = (id: string, ran: string[], on = ['build']) =>
  new Pipeline({ id, on, do: [action(id, ran)] })
const source = (id: string, pipelines: Pipeline[]) => new StaticPipelineSource(pipelines, { id })

describe('Engine with sources that change while it runs', () => {
  it('an array of sources works as always', async () => {
    const ran: string[] = []
    const engine = new Engine({
      bus: new EventBus(),
      pipelines: [source('a', [pipeline('a1', ran)]), source('b', [pipeline('b1', ran)])],
    })
    await engine.dispatch(createEvent('build', {}))
    expect(ran.sort()).toEqual(['a1:build', 'b1:build'])
  })

  it('a function is read on every event: a source added later receives events, a removed one stops', async () => {
    const ran: string[] = []
    const a = source('a', [pipeline('a1', ran)])
    const b = source('b', [pipeline('b1', ran)])
    const current: PipelineSource[] = [a]
    const engine = new Engine({ bus: new EventBus(), pipelines: () => current })

    await engine.dispatch(createEvent('build', {}))
    expect(ran).toEqual(['a1:build'])

    current.push(b)
    ran.length = 0
    await engine.dispatch(createEvent('build', {}))
    expect(ran.sort()).toEqual(['a1:build', 'b1:build'])

    current.splice(0, 1)
    ran.length = 0
    await engine.dispatch(createEvent('build', {}))
    expect(ran).toEqual(['b1:build'])
    expect((await engine.select(createEvent('build', {}))).map(({ id }) => id)).toEqual(['b1'])
  })

  it('a pause in source A resumes in A even if B, added meanwhile, has a pipeline with the same id', async () => {
    const ran: string[] = []
    const implementer = new Agent(
      {
        id: 'implementer',
        provider: 'done',
        prompt: 'p',
        routes: {
          done: {
            to: new PauseAction({
              id: 'wait-ci',
              branches: {
                green: {
                  on: ['check_suite'],
                  when: [new Condition({ field: 'conclusion', op: 'eq', value: 'success' })],
                  to: action('a-review', ran),
                },
              },
            }),
          },
        } as never,
      },
      new ProviderRegistry().register({
        id: 'done',
        run: async (ctx) => {
          ran.push(`implementer:${ctx.ctx.event.type}`)
          await ctx.tools.find((tool) => tool.name === 'submit_done')?.handler({})
          return { outcome: 'success' }
        },
      }),
    )
    const a = source('a', [new Pipeline({ id: 'build', on: ['build'], do: [implementer] })])
    const current: PipelineSource[] = [a]
    const store = new InMemoryExecutionStore()
    const engine = new Engine({ bus: new EventBus(), pipelines: () => current, executions: store })

    await engine.dispatch(event('build'))
    expect(store.current(KEY)?.status).toBe('paused')

    // B trae una pipeline "build" que escucha justo lo que despierta la pausa.
    current.push(source('b', [pipeline('build', ran, ['other'])]))
    expect(await engine.dispatch(event('check_suite', { conclusion: 'success' }))).toBe('resumed')
    expect(ran).toEqual(['implementer:build', 'a-review:check_suite'])
    expect(store.current(KEY)).toBeUndefined()
  })

  it('cost per event with 1 and 50 sources of 7 pipelines (a loose ceiling, it reports the numbers)', async () => {
    const statuses = ['Refine', 'Refined', 'Build', 'Review', 'Done', 'Blocked', 'Backlog']
    const sourceOf = (n: number) =>
      source(
        `s${n}`,
        statuses.map(
          (status) =>
            new Pipeline({
              id: status.toLowerCase(),
              on: ['item.status_changed'],
              scope: { projectId: `s${n}` },
              when: [new Condition({ field: 'status', op: 'eq', value: status })],
              do: [new FunctionAction({ fn: () => undefined })],
            }),
        ),
      )
    const measure = async (count: number): Promise<number> => {
      const sources = Array.from({ length: count }, (_, n) => sourceOf(n))
      const engine = new Engine({ bus: new EventBus(), pipelines: () => sources })
      const events = Array.from({ length: 200 }, (_, n) =>
        createEvent(
          'item.status_changed',
          { status: statuses[n % statuses.length] },
          { scope: { projectId: `s${n % count}` } },
        ),
      )
      await engine.select(events[0] as DomainEvent) // calentar
      const start = performance.now()
      for (const e of events) await engine.select(e)
      return (performance.now() - start) / events.length
    }
    const one = await measure(1)
    const fifty = await measure(50)
    console.log(
      `select por evento: 1 fuente ${one.toFixed(3)} ms, 50 fuentes ${fifty.toFixed(3)} ms`,
    )
    expect(fifty).toBeLessThan(50)
  })
})
