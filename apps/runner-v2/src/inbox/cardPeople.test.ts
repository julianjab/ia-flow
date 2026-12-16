import { describe, expect, it } from 'bun:test'
import { cardPeople } from './cardPeople.js'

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
