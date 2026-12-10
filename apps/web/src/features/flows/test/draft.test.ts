import { describe, expect, it } from 'vitest'
import {
  addAgent,
  agentName,
  conditionText,
  freeRepos,
  missingAgents,
  newFlow,
  removeAgent,
  sameSource,
  sourceText,
  toInput,
  withSource,
  withTemplate,
} from '../draft'
import { catalog, flow } from './fixtures'

const project = { kind: 'project' as const, owner: 'acme', number: 7 }

describe('draft', () => {
  it('starts a new flow on the issue status with the basic template', () => {
    const input = newFlow(catalog)
    expect(input.source).toEqual({ kind: 'issue_status' })
    expect(input.agents.map((a) => [a.agent, a.column])).toEqual([
      ['refiner', 'todo'],
      ['implementer', 'in_progress'],
      ['reviewer', 'in_review'],
    ])
    expect(input.agents.every((a) => a.prompt === null && a.enabled)).toBe(true)
  })

  it('keeps the settings of the agents a new template still has', () => {
    const input = toInput(flow())
    const next = withTemplate(input, 'basic', catalog)
    expect(next.agents.find((a) => a.agent === 'implementer')).toEqual(input.agents[0])
    expect(withTemplate(input, 'review', catalog).agents.map((a) => a.agent)).toEqual(['reviewer'])
  })

  it('moves each agent to its column in the new source, or the first one that runs', () => {
    const moved = withSource(newFlow(catalog), project, catalog)
    expect(moved.agents.map((a) => [a.agent, a.column])).toEqual([
      ['refiner', 'Refine'],
      ['implementer', 'Build'],
      ['reviewer', 'Refine'],
    ])
    const back = withSource(moved, { kind: 'issue_status' }, catalog)
    expect(back.agents.map((a) => a.column)).toEqual(['todo', 'in_progress', 'in_review'])
  })

  it('offers the runner repos that no other flow has', () => {
    const flows = [flow(), flow({ id: 'f2', repos: ['acme/web'] })]
    expect(freeRepos(catalog, flows, 'f1')).toEqual(['acme/api', 'acme/app'])
    expect(freeRepos(catalog, flows, null)).toEqual(['acme/app'])
  })

  it('names the source and the condition the way the board shows them', () => {
    expect(sourceText({ kind: 'issue_status' }, catalog)).toBe('Status del issue')
    expect(sourceText(project, catalog)).toBe('Project · Sprint')
    expect(sameSource(project, { ...project })).toBe(true)
    expect(sameSource(project, { kind: 'issue_status' })).toBe(false)
    expect(conditionText({ op: 'lacks_label', label: 'blocked' })).toBe('Sin label blocked')
  })

  it('strips what the runner owns from a saved flow', () => {
    expect(toInput(flow())).not.toHaveProperty('id')
    expect(toInput(flow())).not.toHaveProperty('updated_at')
  })

  it('adds a catalog agent in the chosen column, and only the ones the flow lacks', () => {
    const input = toInput(flow())
    expect(missingAgents(input, catalog).map((a) => a.id)).toEqual(['refiner', 'reviewer'])
    const { input: next, added } = addAgent(input, 'refiner', 'in_review', catalog)
    expect(added).toBe('refiner')
    expect(next.agents.find((a) => a.agent === 'refiner')?.column).toBe('in_review')
  })

  it('adds an own agent with a free id and keeps it across templates', () => {
    const first = addAgent(toInput(flow()), 'custom', 'todo', catalog)
    const second = addAgent(first.input, 'custom', 'todo', catalog)
    expect([first.added, second.added]).toEqual(['custom-1', 'custom-2'])
    const own = second.input.agents.find((a) => a.agent === 'custom-1')
    expect(own && agentName(own, catalog)).toBe('Agente propio 1')
    const review = withTemplate(second.input, 'review', catalog)
    expect(review.agents.map((a) => a.agent)).toEqual(['reviewer', 'custom-1', 'custom-2'])
    expect(removeAgent(review, 'custom-1').agents.map((a) => a.agent)).toEqual([
      'reviewer',
      'custom-2',
    ])
  })
})
