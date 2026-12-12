import { describe, expect, it, vi } from 'vitest'
import { createEvent } from '../../events/DomainEvent.js'
import { EventBus } from '../../events/EventBus.js'
import { FunctionAction } from '../../pipeline/actions/FunctionAction.js'
import { PauseAction } from '../../pipeline/actions/PauseAction.js'
import { Pipeline, type PipelineProps } from '../../pipeline/Pipeline.js'
import { Engine } from '../Engine.js'
import { InMemoryExecutionStore } from '../InMemoryExecutionStore.js'
import { StaticPipelineSource } from '../PipelineSource.js'

/** Una acción que anota qué lead corrió y espera a que la suelten (`release(lead)`). */
function gated() {
  const ran: string[] = []
  const gates = new Map<string, (() => void)[]>()
  const step = new FunctionAction({
    id: 'classify',
    fn: async (ctx) => {
      const lead = String((ctx.event.payload as { lead_id?: unknown }).lead_id)
      ran.push(lead)
      await new Promise<void>((resolve) => gates.set(lead, [...(gates.get(lead) ?? []), resolve]))
    },
  })
  const release = (lead: string) => gates.get(lead)?.shift()?.()
  return { ran, step, release }
}

function engineWith(props: Partial<PipelineProps> & Pick<PipelineProps, 'do'>) {
  const store = new InMemoryExecutionStore()
  const engine = new Engine({
    bus: new EventBus(),
    pipelines: new StaticPipelineSource([
      new Pipeline({ id: 'classify-lead', on: ['acme.lead_created'], ...props }),
    ]),
    executions: store,
  })
  return { engine, store }
}

const lead = (id: number | undefined, scope?: Record<string, unknown>) =>
  createEvent('acme.lead_created', id === undefined ? {} : { lead_id: id }, scope ? { scope } : {})
const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('Engine: concurrency key per pipeline (Pipeline.key)', () => {
  it('two events with the same key share the queue; with different keys they run in parallel', async () => {
    const { ran, step, release } = gated()
    // `keep`: con el default (`replace`), dos del mismo lead que esperan juntos corren una vez.
    const { engine } = engineWith({ key: '{{lead_id}}', ifQueued: 'keep', do: [step] })

    const first = engine.dispatch(lead(1))
    const same = engine.dispatch(lead(1))
    const other = engine.dispatch(lead(2))
    await tick()
    expect([...ran].sort()).toEqual(['1', '2'])

    release('1')
    await vi.waitFor(() => expect([...ran].sort()).toEqual(['1', '1', '2']))
    release('1')
    release('2')
    await Promise.all([first, same, other])
  })

  it('maxRuns counts per key: the second run of a lead goes to onExhausted, another lead runs', async () => {
    const ran: string[] = []
    const { engine } = engineWith({
      key: '{{lead_id}}',
      ifQueued: 'keep',
      do: [new FunctionAction({ fn: (ctx) => ran.push(`run:${ctx.event.payload.lead_id}`) })],
      maxRuns: {
        max: 1,
        onExhausted: [
          new FunctionAction({ fn: (ctx) => ran.push(`exhausted:${ctx.event.payload.lead_id}`) }),
        ],
      },
    })

    await engine.dispatch(lead(7))
    await engine.dispatch(lead(7))
    await engine.dispatch(lead(8))
    expect(ran).toEqual(['run:7', 'exhausted:7', 'run:8'])
  })

  it('without a key, a pipeline with no agents runs each event on its own, as always', async () => {
    const { ran, step, release } = gated()
    const { engine } = engineWith({ do: [step] })
    const scope = { issue: 'o/r#1' }

    const a = engine.dispatch(lead(1, scope))
    const b = engine.dispatch(lead(1, scope))
    await tick()
    expect(ran).toEqual(['1', '1'])
    release('1')
    await tick()
    release('1')
    await Promise.all([a, b])
  })

  it('a key that does not resolve makes the event run alone', async () => {
    const { ran, step, release } = gated()
    const { engine } = engineWith({ key: '{{lead_id}}', do: [step] })

    // Con la misma clave, el segundo reemplazaría al primero (`ifQueued: replace`): corren los dos.
    const a = engine.dispatch(lead(undefined))
    const b = engine.dispatch(lead(undefined))
    await tick()
    expect(ran).toEqual(['undefined', 'undefined'])
    release('undefined')
    await tick()
    release('undefined')
    await Promise.all([a, b])
  })

  it('a pause is woken only by an event that gives the same key', async () => {
    const ran: string[] = []
    const store = new InMemoryExecutionStore()
    const engine = new Engine({
      bus: new EventBus(),
      pipelines: new StaticPipelineSource([
        new Pipeline({
          id: 'wait-payment',
          on: ['acme.lead_created'],
          key: '{{lead_id}}',
          do: [
            new PauseAction({
              id: 'wait',
              branches: {
                paid: {
                  on: ['acme.paid'],
                  to: new FunctionAction({
                    fn: (ctx) => ran.push(`paid:${ctx.event.payload.lead_id}`),
                  }),
                },
              },
            }),
          ],
        }),
      ]),
      executions: store,
    })

    await engine.dispatch(lead(1))
    expect(store.current('1')?.status).toBe('paused')

    expect(await engine.dispatch(createEvent('acme.paid', { lead_id: 2 }))).toBe('skipped')
    expect(store.current('1')?.status).toBe('paused')

    expect(await engine.dispatch(createEvent('acme.paid', { lead_id: 1 }))).toBe('resumed')
    expect(ran).toEqual(['paid:1'])
  })
})
