import { describe, expect, it } from 'vitest'
import { failureChanges, failureFlowId, rowOfFlow, rowsOf } from '../model/failures'

const comment = { action: 'comment', with: { body: '@{{task.owner}} falló' } }
const agents = ['refiner', 'implementer', 'reviewer']

describe('si algo sale mal', () => {
  it('sin flujos, las tres filas fijas vacías', () => {
    expect(rowsOf([]).map((r) => [r.kind, r.agent, r.steps.length])).toEqual([
      ['failed', null, 0],
      ['interrupted', null, 0],
      ['exhausted', null, 0],
    ])
  })

  it('lee una fila de cada flujo fallas-*, y las excepciones al final', () => {
    const rows = rowsOf([
      { id: 'fallas-falla', on: ['agent.refiner.failed'], do: [comment] },
      { id: 'fallas-falla-reviewer', on: ['agent.reviewer.failed'], do: [] },
      { id: 'fallas-agotado', on: ['pipeline.build.exhausted'], do: [comment] },
    ])
    expect(rows[0]).toEqual({ kind: 'failed', agent: null, flows: [], steps: [comment] })
    expect(rows[2]).toEqual({ kind: 'exhausted', agent: null, flows: ['build'], steps: [comment] })
    expect(rows[3]).toMatchObject({ kind: 'failed', agent: 'reviewer' })
    expect(rowOfFlow({ id: 'review', on: [], do: [] })).toBeNull()
  })

  it('cualquier agente escucha a todos menos a los que tienen excepción', () => {
    const rows = [
      { kind: 'failed' as const, agent: null, flows: [], steps: [comment] },
      { kind: 'failed' as const, agent: 'reviewer', flows: [], steps: [{ emit: 'review.failed' }] },
    ]
    const { puts, deletes } = failureChanges([], rows, agents)
    expect(puts).toEqual([
      {
        id: 'fallas-falla',
        name: 'Si algo sale mal: falla',
        on: ['agent.refiner.failed', 'agent.implementer.failed'],
        do: [comment],
      },
      {
        id: 'fallas-falla-reviewer',
        name: 'Si algo sale mal: falla (reviewer)',
        on: ['agent.reviewer.failed'],
        do: [{ emit: 'review.failed' }],
      },
    ])
    expect(deletes).toEqual([])
  })

  it('una fila que queda sin pasos borra su flujo; lo que no cambió no se reescribe', () => {
    const saved = [
      {
        id: 'fallas-falla',
        name: 'Si algo sale mal: falla',
        on: agents.map((a) => `agent.${a}.failed`),
        do: [comment],
      },
      {
        id: 'fallas-interrumpido',
        name: 'Si algo sale mal: interrumpido',
        on: ['agent.refiner.interrupted'],
        do: [comment],
      },
    ]
    const rows = rowsOf(saved).map((r) => (r.kind === 'interrupted' ? { ...r, steps: [] } : r))
    expect(failureChanges(saved, rows, agents)).toEqual({
      puts: [],
      deletes: ['fallas-interrumpido'],
    })
  })

  it('tope agotado sin reglas elegidas no escribe nada', () => {
    const rows = [{ kind: 'exhausted' as const, agent: null, flows: [], steps: [comment] }]
    expect(failureChanges([], rows, agents).puts).toEqual([])
    expect(failureFlowId({ kind: 'interrupted', agent: 'refiner' })).toBe(
      'fallas-interrumpido-refiner',
    )
  })
})
