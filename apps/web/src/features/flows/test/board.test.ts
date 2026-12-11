import type { AgentCard, CardRun } from '@ia-flow/shared'
import { describe, expect, it } from 'vitest'
import {
  ANYWHERE,
  addCard,
  advancedSummary,
  agentName,
  cardsAt,
  hasTrigger,
  onlyTrigger,
  plainBrief,
  removeCard,
  reorder,
  toggleTrigger,
  withTriggers,
} from '../board'
import { newFlow, newRun } from '../draft'
import { catalog } from './fixtures'

const todo = { column: 'todo' }
const agentsAt = (input: ReturnType<typeof newFlow>, place = todo) =>
  cardsAt(input.board, place).map(({ card }) => card.agent)

describe('board', () => {
  it('adds a catalog agent seeded, an existing one again, and an own one with a free id', () => {
    let input = withoutAgent(newFlow(catalog), 'reviewer')
    const seeded = addCard(input, 'reviewer', todo, catalog)
    input = seeded.input
    expect(input.board.agents.some((a) => a.id === 'reviewer')).toBe(true)
    expect(input.board.cards[seeded.added]?.runs[0]?.brief).toBe('Llega a la columna del Reviewer.')
    input = addCard(input, 'refiner', todo, catalog).input
    expect(input.board.agents.filter((a) => a.id === 'refiner')).toHaveLength(1)
    const first = addCard(input, 'custom', todo, catalog)
    const second = addCard(first.input, 'custom', todo, catalog)
    expect(agentsAt(second.input)).toEqual([
      'refiner',
      'reviewer',
      'refiner',
      'custom-1',
      'custom-2',
    ])
    expect(agentName('custom-2', catalog)).toBe('Agente propio 2')
    expect(second.input.board.agents.find((a) => a.id === 'custom-1')?.prompt).toBe('')
  })

  it('reorders the cards of a place and renumbers their priority', () => {
    const input = addCard(newFlow(catalog), 'custom', todo, catalog).input
    const board = reorder(input.board, todo, 1, 0)
    expect(agentsAt({ ...input, board })).toEqual(['custom-1', 'refiner'])
    expect(cardsAt(board, todo).map(({ card }) => card.runs[0]?.order)).toEqual([0, 1])
    expect(reorder(board, todo, 0, 5)).toBe(board)
    expect(cardsAt(board, ANYWHERE).map(({ card }) => card.agent)).toEqual(['implementer'])
  })

  it('drops an agent with its last card', () => {
    const input = newFlow(catalog)
    const at = input.board.cards.findIndex((c) => c.agent === 'implementer')
    const once = removeCard(input.board, at)
    expect(once.agents.some((a) => a.id === 'implementer')).toBe(true)
    const twice = removeCard(
      once,
      once.cards.findIndex((c) => c.agent === 'implementer'),
    )
    expect(twice.agents.some((a) => a.id === 'implementer')).toBe(false)
  })

  it('detaches a run from its pipeline when its triggers change', () => {
    const read: CardRun = {
      ...newRun(['arrive'], [], 0),
      pipeline: '10-refine',
      on: ['issue.status_changed'],
      advanced: { concurrency: 'keep' },
    }
    const run = withTriggers(read, ['arrive', 'comment'])
    expect(run.pipeline).toBeUndefined()
    expect(run.on).toBeUndefined()
    expect(run.advanced).toEqual({})
    expect(advancedSummary(read)[0]).toContain('10-refine')
    expect(advancedSummary(run)).toContain(
      'Si ya corre algo y la card cambia de columna, lo interrumpe.',
    )
  })

  it('adds «CI en rojo» as a run of its own and leaves the arrival in its pipeline', () => {
    const arrive: CardRun = {
      ...newRun(['arrive'], [{ field: 'item.labels', op: 'notContains', value: 'blocked' }], 2),
      pipeline: '20-build',
      on: ['issue.status_changed'],
      advanced: { exclusive: true },
    }
    const card: AgentCard = { agent: 'implementer', place: { column: 'Build' }, runs: [arrive] }
    const on = toggleTrigger(card, 'ci')
    expect(on.runs[0]).toBe(arrive)
    expect(on.runs[1]).toMatchObject({
      order: 2,
      triggers: ['ci'],
      conditions: { pipeline: [], step: [{ field: 'conclusion', op: 'eq', value: 'failure' }] },
    })
    expect(on.runs[1]?.pipeline).toBeUndefined()
    expect(hasTrigger(on, 'ci')).toBe(true)
    const off = toggleTrigger(on, 'ci')
    expect(off.runs).toEqual([arrive])
    expect(onlyTrigger(off, 'arrive')).toBe(true)
    expect(toggleTrigger(off, 'arrive')).toBe(off)
  })

  it('takes a trigger out of a run that mixes several, with its condition', () => {
    const mixed = {
      ...newRun(['arrive', 'ci'], [{ field: 'conclusion', op: 'eq', value: 'failure' }], 0),
      pipeline: 'mixed',
    } as CardRun
    const card: AgentCard = { agent: 'implementer', place: { column: 'Build' }, runs: [mixed] }
    const off = toggleTrigger(card, 'ci')
    expect(off.runs).toHaveLength(1)
    expect(off.runs[0]).toMatchObject({ triggers: ['arrive'], conditions: { step: [] } })
    expect(off.runs[0]?.pipeline).toBeUndefined()
  })
})

function withoutAgent(input: ReturnType<typeof newFlow>, id: string) {
  return {
    ...input,
    board: {
      ...input.board,
      cards: input.board.cards.filter((c) => c.agent !== id),
      agents: input.board.agents.filter((a) => a.id !== id),
    },
  }
}

describe('plainBrief', () => {
  it('reads a markdown brief as running text and keeps snake_case words', () => {
    expect(
      plainBrief(
        '## Contexto\n- **Llega** sin plan: usá `update_issue`.\n- Ver [el PRD](https://x).',
      ),
    ).toBe('Contexto Llega sin plan: usá update_issue. Ver el PRD.')
    expect(plainBrief('Un *énfasis* y un _otro_ en snake_case_word.')).toBe(
      'Un énfasis y un otro en snake_case_word.',
    )
  })
})
