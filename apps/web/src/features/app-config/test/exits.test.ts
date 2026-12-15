import { describe, expect, it } from 'vitest'
import { exitNameProblem, exitsOf, toggleExit, withExit } from '../model/exits'

const agent = {
  id: 'implementer',
  prompt: '',
  exits: {
    done: { description: 'Terminó' },
    blocked: { description: 'Le falta algo', input: { reason: { type: 'string' } } },
    needs_design: { description: 'Pide diseño', optional: true, default: 'end' },
  },
}

describe('las salidas de un paso', () => {
  it('sin exits en el paso, se ofrecen todas menos las opcionales', () => {
    expect(exitsOf(agent, { agent: 'implementer' })).toEqual([
      {
        name: 'done',
        description: 'Terminó',
        brings: [],
        optional: false,
        offered: true,
        hasDefault: false,
      },
      {
        name: 'blocked',
        description: 'Le falta algo',
        brings: ['reason'],
        optional: false,
        offered: true,
        hasDefault: false,
      },
      {
        name: 'needs_design',
        description: 'Pide diseño',
        brings: [],
        optional: true,
        offered: false,
        hasDefault: true,
      },
    ])
  })

  it('un agente sin exits tiene done', () => {
    expect(exitsOf({ id: 'a', prompt: '' }, {}).map((e) => e.name)).toEqual(['done'])
  })

  it('prender una opcional nombra las que ofrece; volver a lo de siempre quita exits', () => {
    const step = { agent: 'implementer' }
    const on = toggleExit(agent, step, 'needs_design', true)
    expect(on).toEqual({ done: {}, blocked: {}, needs_design: {} })
    expect(toggleExit(agent, { ...step, exits: on }, 'needs_design', false)).toBeUndefined()
    expect(toggleExit(agent, step, 'blocked', false)).toEqual({ done: {} })
  })

  it('conserva el texto propio de una salida en el paso', () => {
    const step = { agent: 'implementer', exits: { done: { description: 'acá' }, blocked: {} } }
    expect(toggleExit(agent, step, 'needs_design', true)).toEqual({
      done: { description: 'acá' },
      blocked: {},
      needs_design: {},
    })
  })

  it('una salida nueva va al agente con lo que trae; si no tenía exits, declara done', () => {
    expect(
      withExit(
        { id: 'a', prompt: '' },
        { name: 'stuck', description: 'Se trabó', brings: ['why'], optional: true },
      ),
    ).toEqual({
      id: 'a',
      prompt: '',
      exits: {
        done: {},
        stuck: { description: 'Se trabó', input: { why: { type: 'string' } }, optional: true },
      },
    })
  })

  it('el nombre: formato, del motor o repetido', () => {
    expect(exitNameProblem('Listo', agent)).toMatch(/Minúsculas/)
    expect(exitNameProblem('failed', agent)).toBe('Ese nombre es del motor.')
    expect(exitNameProblem('blocked', agent)).toBe('El agente ya tiene esa salida.')
    expect(exitNameProblem('needs_review', agent)).toBeNull()
  })
})
