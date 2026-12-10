import type { Flow, FlowCatalog } from '@ia-flow/shared'

const agent = (id: string, name: string, issue: string, project: string) => ({
  id,
  name,
  does: `${name} hace lo suyo`,
  default_model: 'claude-sonnet-5-5',
  default_prompt: `Sos el ${name}.`,
  default_budget_usd: 2,
  default_condition: { op: 'always' as const },
  default_column: { issue_status: issue, project },
})

export const catalog: FlowCatalog = {
  templates: [
    {
      id: 'basic',
      name: 'Básico',
      description: 'Refina, implementa y revisa',
      agents: ['refiner', 'implementer', 'reviewer'],
    },
    {
      id: 'review',
      name: 'Solo revisión',
      description: 'Un reviewer en cada PR',
      agents: ['reviewer'],
    },
  ],
  agents: [
    agent('refiner', 'Refiner', 'todo', 'Refine'),
    agent('implementer', 'Implementer', 'in_progress', 'Build'),
    agent('reviewer', 'Reviewer', 'in_review', 'Review'),
  ],
  models: [
    { id: 'claude-sonnet-5-5', name: 'Sonnet 5.5', note: 'Equilibrado' },
    { id: 'claude-opus-5-5', name: 'Opus 5.5', note: 'El más capaz' },
  ],
  issue_status_columns: [
    { id: 'backlog', name: 'Backlog', runs_agents: false },
    { id: 'todo', name: 'Todo', runs_agents: true },
    { id: 'in_progress', name: 'In progress', runs_agents: true },
    { id: 'in_review', name: 'In review', runs_agents: true },
    { id: 'done', name: 'Done', runs_agents: false },
  ],
  projects: [
    {
      owner: 'acme',
      number: 7,
      title: 'Sprint',
      columns: [
        { id: 'Backlog', name: 'Backlog', runs_agents: false },
        { id: 'Refine', name: 'Refine', runs_agents: true },
        { id: 'Build', name: 'Build', runs_agents: true },
        { id: 'Done', name: 'Done', runs_agents: false },
      ],
    },
  ],
  repos: ['acme/api', 'acme/web', 'acme/app'],
}

export const flow = (over: Partial<Flow> = {}): Flow => ({
  id: 'f1',
  created_at: '2026-12-10T10:00:00.000Z',
  updated_at: '2026-12-10T10:00:00.000Z',
  name: 'Backend',
  paused: false,
  repos: ['acme/api'],
  source: { kind: 'issue_status' },
  template: 'basic',
  agents: [
    {
      agent: 'implementer',
      enabled: true,
      column: 'in_progress',
      condition: { op: 'always' },
      model: 'claude-opus-5-5',
      prompt: null,
      budget_usd: 5,
      max_tries: 3,
    },
  ],
  pr_rules: { ci_failed: true, changes_requested: true, mention: false },
  ...over,
})
