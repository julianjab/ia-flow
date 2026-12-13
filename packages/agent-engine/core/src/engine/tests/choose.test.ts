import { describe, expect, it } from 'vitest'
import { Condition } from '../../condition/Condition.js'
import { createEvent, type DomainEvent } from '../../events/DomainEvent.js'
import { EventBus } from '../../events/EventBus.js'
import { FunctionAction } from '../../pipeline/actions/FunctionAction.js'
import { PauseAction } from '../../pipeline/actions/PauseAction.js'
import { ChooseStep } from '../../pipeline/ChooseStep.js'
import { Pipeline } from '../../pipeline/Pipeline.js'
import { Engine } from '../Engine.js'
import { InMemoryExecutionStore } from '../InMemoryExecutionStore.js'

const TASK = { projectId: 'p', issue: 7 }
const event = (type: string, payload: Record<string, unknown> = {}): DomainEvent =>
  createEvent(type, payload, { scope: TASK })
const repo = (value: string) => [new Condition({ field: 'repo', op: 'eq', value })]

describe('paso choose', () => {
  it('corre sólo la primera alternativa cuyo when pasa, y lo que sigue en do[] corre igual', async () => {
    const ran: string[] = []
    const alt = (id: string, value: string) =>
      new FunctionAction({ id, when: repo(value), fn: () => void ran.push(id) })
    let seen: unknown
    const pipeline = new Pipeline({
      id: 'p',
      on: ['a'],
      do: [
        new ChooseStep({
          id: 'pick',
          alternatives: [alt('frontend', 'front'), alt('any-1', 'back'), alt('any-2', 'back')],
        }),
        new FunctionAction({
          id: 'after',
          fn: (ctx) => {
            ran.push('after')
            seen = ctx.steps.pick
          },
        }),
      ],
    })
    const engine = new Engine({ bus: new EventBus(), pipelines: [{ list: () => [pipeline] }] })

    await engine.dispatch(event('a', { repo: 'back' }))
    expect(seen).toEqual({ chose: 'any-1' })
    await engine.dispatch(event('a', { repo: 'front' }))
    expect(seen).toEqual({ chose: 'frontend' })
    await engine.dispatch(event('a', { repo: 'mobile' }))
    expect(seen).toEqual({ chose: null })

    expect(ran).toEqual(['any-1', 'after', 'frontend', 'after', 'after'])
  })

  it('una alternativa que pausa se reanuda por su rama y después sigue con lo que venía tras el choose', async () => {
    const ran: string[] = []
    const waitCi = new PauseAction({
      id: 'wait-ci',
      branches: {
        green: {
          on: ['check_suite'],
          to: new FunctionAction({ id: 'review', fn: () => void ran.push('review') }),
        },
      },
    })
    const pipeline = new Pipeline({
      id: 'build',
      on: ['build'],
      do: [
        new ChooseStep({
          alternatives: [
            new FunctionAction({
              id: 'frontend',
              when: repo('front'),
              fn: () => void ran.push('frontend'),
            }),
            waitCi,
          ],
        }),
        new FunctionAction({ id: 'notify', fn: () => void ran.push('notify') }),
      ],
    })
    const engine = new Engine({
      bus: new EventBus(),
      pipelines: [{ list: () => [pipeline] }],
      executions: new InMemoryExecutionStore(),
    })

    await engine.dispatch(event('build', { repo: 'back' }))
    expect(ran).toEqual([])
    await engine.dispatch(event('check_suite', { repo: 'back' }))

    expect(ran).toEqual(['review', 'notify'])
  })

  it('necesita al menos dos alternativas y no se corre directo', async () => {
    expect(() => new ChooseStep({ alternatives: [new FunctionAction({ fn: () => 1 })] })).toThrow(
      /al menos dos alternativas/,
    )
    const choose = new ChooseStep({
      alternatives: [new FunctionAction({ fn: () => 1 }), new FunctionAction({ fn: () => 2 })],
    })
    await expect(choose.run({} as never)).rejects.toThrow(/lo corre la pipeline/)
  })
})
