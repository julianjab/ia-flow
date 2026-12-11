import type { CardAgent, Flow, FlowCatalog, FlowCatalogAgent } from '@ia-flow/shared'
import { newFlow } from '@/features/flows/draft'

const agent = (
  id: string,
  name: string,
  issue: string,
  project: string,
  parts: Partial<CardAgent> = {},
  seed: Partial<FlowCatalogAgent> = {},
): FlowCatalogAgent => ({
  id,
  name,
  does: `${name} hace lo suyo`,
  default_column: { issue_status: issue, project },
  arrive: { conditions: [], brief: `Llega a la columna del ${name}.` },
  anywhere: [],
  ...seed,
  agent: {
    id,
    prompt: `Sos el ${name}.`,
    runsWhere: 'simple',
    where: { providerConfig: { model: 'claude-sonnet-5-5' } },
    uses: [],
    exits: [{ name: 'done', when: 'Terminó.', effects: [{ kind: 'nothing' }] }],
    advanced: {},
    ...parts,
  },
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
    agent(
      'refiner',
      'Refiner',
      'todo',
      'Refine',
      {
        uses: [
          {
            action: 'post_comment',
            write: true,
            configured: false,
            entry: { action: 'post_comment', allowWrite: true },
          },
        ],
        exits: [
          {
            name: 'done',
            when: 'El plan está en el issue.',
            effects: [{ kind: 'move', column: 'agent:implementer' }],
          },
          {
            name: 'needs_input',
            when: 'Falta una decisión de una persona.',
            effects: [{ kind: 'labels', add: ['blocked'], remove: [] }],
          },
        ],
      },
      {
        arrive: {
          brief: 'Llega sin plan: escribí el plan antes del código.',
          conditions: [
            { field: 'item.labels', op: 'notContains', value: 'blocked' },
            {
              any: [
                { field: 'task_type', op: 'eq', value: 'feature' },
                { field: 'item.labels', op: 'contains', value: 'needs-plan' },
              ],
            },
          ],
        },
      },
    ),
    agent(
      'implementer',
      'Implementer',
      'in_progress',
      'Build',
      {
        exits: [
          {
            name: 'done',
            when: 'El cambio está listo.',
            effects: [{ kind: 'deliver_pr', then: 'agent:reviewer', timeout: '30m' }],
          },
        ],
      },
      {
        anywhere: [
          {
            triggers: ['ci'],
            conditions: [{ field: 'conclusion', op: 'eq', value: 'failure' }],
            brief: 'El CI quedó en rojo: corregilo.',
          },
        ],
      },
    ),
    agent('reviewer', 'Reviewer', 'in_review', 'Review'),
  ],
  models: [
    { id: 'claude-sonnet-5-5', name: 'Sonnet 5.5', note: 'Equilibrado' },
    { id: 'claude-opus-5-5', name: 'Opus 5.5', note: 'El más capaz' },
  ],
  actions: [
    { id: 'post_comment', name: 'Comentar en el issue', writes: true },
    { id: 'update_issue', name: 'Mover, etiquetar o cerrar el issue', writes: true },
    { id: 'pr_checks', name: 'Ver el CI del PR', writes: false },
  ],
  providers: ['local', 'cloud'],
  signals: [],
  issue_status_columns: [
    { id: 'backlog', name: 'Backlog', runs_agents: false },
    { id: 'todo', name: 'Todo', runs_agents: true },
    { id: 'in_progress', name: 'In progress', runs_agents: true },
    { id: 'in_review', name: 'In review', runs_agents: true },
    { id: 'done', name: 'Done', runs_agents: false },
  ],
  issue_boards: [
    {
      project: 'ops',
      columns: [
        { id: 'Todo', name: 'Todo', runs_agents: true },
        { id: 'Build', name: 'Build', runs_agents: true },
        { id: 'Done', name: 'Done', runs_agents: false },
      ],
    },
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

/** Un flujo guardado: la plantilla básica sembrada y una pipeline que quedó a mano. */
export const flow = (over: Partial<Flow> = {}): Flow => {
  const seeded = newFlow(catalog)
  return {
    id: 'f1',
    created_at: '2026-12-10T10:00:00.000Z',
    updated_at: '2026-12-10T10:00:00.000Z',
    ...seeded,
    name: 'Backend',
    repos: ['acme/api'],
    board: {
      ...seeded.board,
      manual: [{ kind: 'pipeline', id: 'release', reasons: ['Corre una acción propia (deploy).'] }],
    },
    ...over,
  }
}
