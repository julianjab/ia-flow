import { ChooseStep, createEvent, Engine, EventBus } from '@ia-flow/agent-engine'
import { describe, expect, it } from 'vitest'
import { DefinitionPipelineSource } from '../DefinitionSource.js'
import { MemorySource, pipelineDoc } from './memory.js'

const eq = (field: string, value: unknown) => ({ field, op: 'eq', value })

function source(pipeline: Record<string, unknown>, ran: string[]) {
  return new DefinitionPipelineSource(
    new MemorySource({ id: 's', agents: [], pipelines: [pipelineDoc(pipeline)] }),
    {
      functions: {
        front: () => void ran.push('front'),
        back: () => void ran.push('back'),
        after: () => void ran.push('after'),
      },
    },
  )
}

describe('ChooseStepFactory', () => {
  it('arma un ChooseStep con sus alternativas en orden y corre la primera que pasa', async () => {
    const ran: string[] = []
    const pipelines = source(
      {
        id: 'p',
        on: ['x'],
        do: [
          {
            choose: [
              { function: 'front', id: 'front', when: [eq('repo', 'front')] },
              { function: 'back', id: 'back' },
            ],
            id: 'pick',
          },
          { function: 'after', id: 'after', when: [eq('steps.pick.chose', 'back')] },
        ],
      },
      ran,
    )
    const choose = pipelines.list()[0]?.do[0]
    expect(choose).toBeInstanceOf(ChooseStep)
    expect((choose as ChooseStep).alternatives.map((a) => a.id)).toEqual(['front', 'back'])

    const engine = new Engine({ bus: new EventBus(), pipelines })
    await engine.dispatch(createEvent('x', { repo: 'back' }))
    await engine.dispatch(createEvent('x', { repo: 'front' }))
    expect(ran).toEqual(['back', 'after', 'front'])
  })

  it('una alternativa se puede reusar por ref, y hacen falta al menos dos', () => {
    const ran: string[] = []
    expect(() =>
      source({ id: 'one', on: ['x'], do: [{ choose: [{ function: 'front' }] }] }, ran).list(),
    ).toThrow(/choose inválido/)

    const pipelines = source(
      {
        id: 'ref',
        on: ['x'],
        do: [
          {
            choose: [
              { function: 'front', id: 'front' },
              { function: 'back', id: 'back' },
            ],
          },
          { ref: 'back' },
        ],
      },
      ran,
    )
    const steps = pipelines.list()[0]?.do ?? []
    expect(steps[1]).toBe((steps[0] as ChooseStep).alternatives[1])
  })
})
