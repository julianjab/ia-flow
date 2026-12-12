import { describe, expect, it } from 'vitest'
import {
  forSave,
  freeRepos,
  fromTemplate,
  newFlow,
  sameSource,
  seededAgent,
  sourceText,
  toInput,
  withSource,
  withTemplate,
} from '../draft'
import { catalog, flow } from './fixtures'

const project = { kind: 'project' as const, owner: 'acme', number: 7 }
const places = (input: ReturnType<typeof newFlow>) =>
  input.board.cards.map((card) => [card.agent, 'column' in card.place ? card.place.column : '*'])

describe('draft', () => {
  it('seeds a new flow with the basic template: a card per column and the anywhere ones', () => {
    const input = newFlow(catalog)
    expect(input.source).toEqual({ kind: 'issue_status' })
    expect(places(input)).toEqual([
      ['refiner', 'todo'],
      ['implementer', 'in_progress'],
      ['implementer', '*'],
      ['reviewer', 'in_review'],
    ])
    expect(input.board.agents.map((agent) => agent.id)).toEqual([
      'refiner',
      'implementer',
      'reviewer',
    ])
    const ci = input.board.cards[2]?.runs[0]
    expect(ci?.triggers).toEqual(['ci'])
    expect(ci?.conditions.step).toEqual([{ field: 'conclusion', op: 'eq', value: 'failure' }])
    expect(ci?.pipeline).toBeUndefined()
  })

  it('does not save a labels effect without labels', () => {
    const input = newFlow(catalog)
    const [agent] = input.board.agents
    const exits = [
      { name: 'a', effects: [{ kind: 'labels' as const, add: [], remove: [] }] },
      {
        name: 'b',
        effects: [
          { kind: 'labels' as const, add: [], remove: [] },
          { kind: 'labels' as const, add: ['x'], remove: [] },
        ],
      },
    ]
    const saved = forSave({ ...input, board: { ...input.board, agents: [{ ...agent!, exits }] } })
    expect(saved.board.agents[0]?.exits.map((exit) => exit.effects)).toEqual([
      [{ kind: 'nothing' }],
      [{ kind: 'labels', add: ['x'], remove: [] }],
    ])
  })

  it('starts a new flow on the first provider of the runner', () => {
    expect(newFlow(catalog).provider).toBe('local')
    expect(newFlow({ ...catalog, providers: [] }).provider).toBeUndefined()
  })

  it('moves the cards to the columns a board of issues declares', () => {
    const issues = { kind: 'issues' as const, project: 'ops' }
    const input = withSource(newFlow(catalog), issues, catalog)
    expect(new Set(places(input).map(([, column]) => column))).toEqual(
      new Set(['Todo', 'Build', '*']),
    )
    expect(sameSource(issues, { kind: 'issues', project: 'ops' })).toBe(true)
    expect(sameSource(issues, { kind: 'issue_status' })).toBe(false)
    expect(sourceText(issues, catalog)).toBe('Issues · ops')
  })

  it('resolves the column of another agent in the seeded exits', () => {
    const refiner = catalog.agents[0]
    if (!refiner) throw new Error('fixture')
    const onIssue = seededAgent(refiner, { kind: 'issue_status' }, catalog)
    expect(onIssue.exits[0]?.effects).toEqual([{ kind: 'move', column: 'in_progress' }])
    const onProject = seededAgent(refiner, project, catalog)
    expect(onProject.exits[0]?.effects).toEqual([{ kind: 'move', column: 'Build' }])
  })

  it('tells an agent that still is its seed from one that changed', () => {
    const input = newFlow(catalog)
    const [refiner] = input.board.agents
    if (!refiner) throw new Error('fixture')
    expect(fromTemplate(refiner, input.source, catalog)).toBe(true)
    expect(fromTemplate({ ...refiner, prompt: 'Otro' }, input.source, catalog)).toBe(false)
  })

  it('keeps the agents a new template still has and drops the catalog ones it lacks', () => {
    const input = toInput(flow())
    const changed = {
      ...input,
      board: {
        ...input.board,
        agents: input.board.agents.map((a) => (a.id === 'reviewer' ? { ...a, prompt: 'Mío' } : a)),
      },
    }
    const review = withTemplate(changed, 'review', catalog)
    expect(review.board.agents.map((a) => [a.id, a.prompt])).toEqual([['reviewer', 'Mío']])
    expect(places(review)).toEqual([['reviewer', 'in_review']])
    expect(review.board.manual).toEqual(input.board.manual)
  })

  it('moves each card to its column in the new source, or the first one that runs', () => {
    const moved = withSource(newFlow(catalog), project, catalog)
    expect(places(moved)).toEqual([
      ['refiner', 'Refine'],
      ['implementer', 'Build'],
      ['implementer', '*'],
      ['reviewer', 'Refine'],
    ])
    expect(moved.board.agents[0]?.exits[0]?.effects).toEqual([{ kind: 'move', column: 'Build' }])
    const back = withSource(moved, { kind: 'issue_status' }, catalog)
    expect(places(back).map(([, column]) => column)).toEqual([
      'todo',
      'in_progress',
      '*',
      'in_review',
    ])
  })

  it('offers the runner repos that no other flow has', () => {
    const flows = [flow(), flow({ id: 'f2', repos: ['acme/web'] })]
    expect(freeRepos(catalog, flows, 'f1')).toEqual(['acme/api', 'acme/app'])
    expect(freeRepos(catalog, flows, null)).toEqual(['acme/app'])
  })

  it('names the source the way the board shows it', () => {
    expect(sourceText({ kind: 'issue_status' }, catalog)).toBe('Status del issue')
    expect(sourceText(project, catalog)).toBe('Project · Sprint')
    expect(sameSource(project, { ...project })).toBe(true)
    expect(sameSource(project, { kind: 'issue_status' })).toBe(false)
  })

  it('strips what the runner owns from a saved flow', () => {
    expect(toInput(flow())).not.toHaveProperty('id')
    expect(toInput(flow())).not.toHaveProperty('updated_at')
  })
})
