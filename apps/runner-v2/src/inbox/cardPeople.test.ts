import { describe, expect, it } from 'bun:test'
import { cardPeople, relationsOf } from './cardPeople.js'

describe('cardPeople', () => {
  it('reads assignees, author and the PR review requests', () => {
    expect(
      cardPeople(
        { author: { login: 'ana' }, assignees: { nodes: [{ login: 'beto' }, { login: 'cami' }] } },
        { reviewRequests: { nodes: [{ requestedReviewer: { login: 'dani' } }] } },
      ),
    ).toEqual({ assignees: ['beto', 'cami'], author: 'ana', reviewRequests: ['dani'] })
  })

  it('leaves out what is empty, like a card without a PR leaves out `pr`', () => {
    expect(cardPeople({ assignees: { nodes: [] } })).toEqual({})
    expect(cardPeople({ author: null, assignees: null }, { reviewRequests: null })).toEqual({})
  })

  it('skips team review requests (no login), nulls and repeats', () => {
    expect(
      cardPeople(
        { assignees: { nodes: [{ login: 'beto' }, null, { login: 'beto' }] } },
        {
          reviewRequests: {
            nodes: [{ requestedReviewer: {} }, null, { requestedReviewer: { login: 'dani' } }],
          },
        },
      ),
    ).toEqual({ assignees: ['beto'], reviewRequests: ['dani'] })
  })
})

describe('relationsOf', () => {
  const card = { assignees: ['Ana', 'beto'], author: 'cami', reviewRequests: ['ANA'] }

  it('says why the card is theirs, case-insensitive like GitHub logins', () => {
    expect(relationsOf(card, 'ana')).toEqual(['assignee', 'reviewer'])
    expect(relationsOf(card, 'Cami')).toEqual(['author'])
  })

  it('is empty when the card is not theirs', () => {
    expect(relationsOf(card, 'dani')).toEqual([])
    expect(relationsOf({}, 'ana')).toEqual([])
  })
})
