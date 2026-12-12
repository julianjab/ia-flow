import type { AgentCard, CardPlace, CardTrigger } from '@ia-flow/shared'
import { describe, expect, it } from 'vitest'
import { newRun } from '../draft'
import { overlaps } from '../overlaps'

const card = (agent: string, place: CardPlace, ...triggers: CardTrigger[][]): AgentCard => ({
  agent,
  place,
  runs: triggers.map((t, order) => newRun(t, [], order)),
})
const board = (...cards: AgentCard[]) => ({ cards, agents: [], manual: [] })

describe('overlaps', () => {
  it('finds an event that runs the same agent from a column and from anywhere', () => {
    const found = overlaps(
      board(
        card('dev', { column: 'build' }, ['arrive'], ['ci']),
        card('dev', { anywhere: true }, ['ci', 'comment']),
      ),
    )
    expect(found).toEqual([{ agent: 'dev', trigger: 'ci', places: ['build', null] }])
  })

  it('finds two runs of one card with the same trigger', () => {
    expect(overlaps(board(card('dev', { column: 'build' }, ['comment'], ['comment'])))).toEqual([
      { agent: 'dev', trigger: 'comment', places: ['build'] },
    ])
  })

  it('does not count arriving, other columns or other agents', () => {
    expect(
      overlaps(
        board(
          card('dev', { column: 'build' }, ['arrive'], ['ci']),
          card('dev', { column: 'review' }, ['arrive'], ['ci']),
          card('qa', { anywhere: true }, ['ci']),
        ),
      ),
    ).toEqual([])
  })
})
