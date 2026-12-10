import { describe, expect, it } from 'bun:test'
import type { Flow, FlowAgent, FlowInput } from '@ia-flow/shared'
import { buildFlowCatalog, projectColumns } from './flowCatalog.js'
import { validateFlow } from './validateFlow.js'

const catalog = buildFlowCatalog({
  repos: ['o/api', 'o/web', 'o/api'],
  projects: [
    {
      owner: 'o',
      number: 7,
      title: 'Sprint',
      columns: projectColumns(['Backlog', 'Build', 'Done']),
    },
  ],
})

const agent = (over: Partial<FlowAgent> = {}): FlowAgent => ({
  agent: 'implementer',
  enabled: true,
  column: 'in_progress',
  condition: { op: 'always' },
  model: 'claude-opus-5-5',
  prompt: null,
  budget_usd: 5,
  max_tries: 3,
  ...over,
})

const input = (over: Partial<FlowInput> = {}): FlowInput => ({
  name: 'Backend',
  paused: false,
  repos: ['o/api'],
  source: { kind: 'issue_status' },
  template: 'basic',
  agents: [agent()],
  pr_rules: { ci_failed: true, changes_requested: true, mention: false },
  ...over,
})

const other = (repos: string[]): Flow => ({
  ...input({ name: 'Web', repos }),
  id: 'f2',
  created_at: '2026-12-10T00:00:00Z',
  updated_at: '2026-12-10T00:00:00Z',
})

describe('buildFlowCatalog', () => {
  it('lists each runner repo once, sorted', () => {
    expect(catalog.repos).toEqual(['o/api', 'o/web'])
  })

  it('marks the idle columns of a Project', () => {
    expect(
      projectColumns(['Backlog', 'Build', 'Blocked', 'Done']).map((c) => c.runs_agents),
    ).toEqual([false, true, false, false])
  })
})

describe('validateFlow', () => {
  it('accepts a flow that fits the catalog', () => {
    expect(validateFlow(input(), { catalog, others: [] })).toEqual([])
  })

  it('rejects a repo that is already in another flow', () => {
    expect(validateFlow(input(), { catalog, others: [other(['o/api'])] })).toEqual([
      'o/api ya está en el flujo «Web»',
    ])
  })

  it('rejects a repo the runner does not see', () => {
    expect(validateFlow(input({ repos: ['x/y'] }), { catalog, others: [] })).toEqual([
      'x/y no es un repo de este runner',
    ])
  })

  it('checks the columns against the Project of the flow', () => {
    const project = { kind: 'project' as const, owner: 'o', number: 7 }
    expect(
      validateFlow(input({ source: project, agents: [agent({ column: 'Build' })] }), {
        catalog,
        others: [],
      }),
    ).toEqual([])
    expect(
      validateFlow(input({ source: project, agents: [agent({ column: 'Done' })] }), {
        catalog,
        others: [],
      }),
    ).toEqual(['implementer: en Done no corren agentes'])
  })

  it('reports a Project the runner does not read once, not per agent', () => {
    const source = { kind: 'project' as const, owner: 'o', number: 99 }
    expect(validateFlow(input({ source }), { catalog, others: [] })).toEqual([
      'El Project o#99 no está en este runner',
    ])
  })

  it('rejects an unknown agent, model or column and a repeated agent', () => {
    const problems = validateFlow(
      input({
        agents: [agent({ agent: 'ghost', model: 'gpt', column: 'nope' }), agent(), agent()],
      }),
      { catalog, others: [] },
    )
    expect(problems).toEqual([
      'Hay un agente repetido',
      'El agente ghost no existe',
      'ghost: el modelo gpt no existe',
      'ghost: la columna nope no existe',
    ])
  })

  it('accepts an own agent only with a name and instructions', () => {
    const own = agent({ agent: 'custom-1', name: 'Docs', prompt: 'Actualizá el README.' })
    expect(validateFlow(input({ agents: [own] }), { catalog, others: [] })).toEqual([])
    expect(
      validateFlow(input({ agents: [agent({ agent: 'custom-2', prompt: '  ' })] }), {
        catalog,
        others: [],
      }),
    ).toEqual(['custom-2: le falta el nombre', 'custom-2: le faltan las instrucciones'])
  })
})
