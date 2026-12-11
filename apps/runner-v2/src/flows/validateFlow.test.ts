import { describe, expect, it } from 'bun:test'
import type { AgentCard, CardAgent, Flow, FlowInput } from '@ia-flow/shared'
import { buildFlowCatalog, projectColumns } from './flowCatalog.js'
import { runnerIssueBoards } from './runnerProjects.js'
import { validateFlow } from './validateFlow.js'

const catalog = buildFlowCatalog({
  repos: ['o/api', 'o/web', 'o/api'],
  projects: [
    {
      owner: 'o',
      number: 7,
      title: 'Sprint',
      columns: projectColumns(['Backlog', 'Build', 'Review', 'Done']),
    },
  ],
})

const card = (agent: string, column: string | null): AgentCard => ({
  agent,
  place: column === null ? { anywhere: true } : { column },
  runs: [
    {
      order: 0,
      triggers: [column === null ? 'ci' : 'arrive'],
      conditions: { pipeline: [], step: [] },
      grouped: false,
      judge: {},
      filters: { column: 'item.status' },
      advanced: {},
    },
  ],
})

const agent = (id: string, over: Partial<CardAgent> = {}): CardAgent => ({
  id,
  prompt: 'Implementá el plan.',
  runsWhere: 'default',
  where: {},
  uses: [],
  exits: [{ name: 'done', effects: [{ kind: 'move', column: 'In review' }] }],
  advanced: {},
  ...over,
})

const input = (over: Partial<FlowInput> = {}): FlowInput => ({
  name: 'Backend',
  paused: false,
  repos: ['o/api'],
  source: { kind: 'issue_status' },
  template: 'basic',
  provider: 'anthropic-api',
  board: {
    cards: [card('implementer', 'In progress'), card('implementer', null)],
    agents: [agent('implementer')],
    manual: [],
  },
  ...over,
})

const board = (cards: AgentCard[], agents: CardAgent[]): FlowInput['board'] => ({
  cards,
  agents,
  manual: [],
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

  it('turns no signal on and names no provider unless the runner says so', () => {
    expect(catalog.signals).toEqual([])
    expect(catalog.providers).toEqual([])
    const runner = buildFlowCatalog({
      repos: [],
      projects: [],
      providers: ['anthropic-api'],
      signals: ['notifyParent'],
    })
    expect(runner.signals).toEqual(['notifyParent'])
    expect(runner.providers).toEqual(['anthropic-api'])
  })
})

describe('validateFlow', () => {
  it('accepts a flow that fits the catalog, with a card in any column', () => {
    expect(validateFlow(input(), { catalog, others: [] })).toEqual([])
  })

  it('reads the columns of a board of issues from the config, with the names its labels carry', () => {
    const issueBoards = runnerIssueBoards([
      {
        id: 'ops',
        board: { owner: 'o', number: 0 },
        boardKind: 'issues',
        issuesBoard: { statuses: ['Todo', 'Build', 'Done'] },
      },
      { id: 'web', board: { owner: 'o', number: 3 }, boardKind: 'projects-v2' },
    ])
    expect(issueBoards.map((b) => [b.project, b.columns.map((c) => c.id)])).toEqual([
      ['ops', ['Todo', 'Build', 'Done']],
    ])
    expect(catalog.issue_status_columns.map((c) => c.id)).toEqual([
      'Backlog',
      'Todo',
      'In progress',
      'In review',
      'Done',
    ])
    const runner = buildFlowCatalog({ repos: ['o/api'], projects: [], issueBoards })
    const onOps = input({
      source: { kind: 'issues', project: 'ops' },
      board: board([card('implementer', 'Build')], [agent('implementer', { exits: [] })]),
    })
    expect(validateFlow(onOps, { catalog: runner, others: [] })).toEqual([])
    expect(
      validateFlow(
        { ...onOps, source: { kind: 'issues', project: 'nope' } },
        { catalog: runner, others: [] },
      ),
    ).toEqual(['El board de issues de nope no está en este runner'])
  })

  it('asks where an agent runs: its own provider, or the one of the flow from the runner', () => {
    const { provider: _provider, ...bare } = input()
    expect(validateFlow(bare, { catalog, others: [] })).toEqual([
      'implementer: no dice dónde corre y el flujo no tiene un provider por defecto',
    ])
    const own = { ...bare.board, agents: [agent('implementer', { where: { provider: 'x' } })] }
    expect(validateFlow({ ...bare, board: own }, { catalog, others: [] })).toEqual([])
    const runner = { ...catalog, providers: ['anthropic-api', 'claude-tmux'] }
    expect(validateFlow(input({ provider: 'nope' }), { catalog: runner, others: [] })).toEqual([
      'El provider nope no es de este runner',
    ])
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

  it('checks cards and exits against the columns of the Project of the flow', () => {
    const source = { kind: 'project' as const, owner: 'o', number: 7 }
    const reviewing = agent('implementer', {
      exits: [{ name: 'done', effects: [{ kind: 'deliver_pr', then: 'Review', timeout: '30m' }] }],
    })
    expect(
      validateFlow(input({ source, board: board([card('implementer', 'Build')], [reviewing]) }), {
        catalog,
        others: [],
      }),
    ).toEqual([])
    expect(
      validateFlow(
        input({ source, board: board([card('implementer', 'Done')], [agent('implementer')]) }),
        {
          catalog,
          others: [],
        },
      ),
    ).toEqual([
      'implementer: en Done no corren agentes',
      'implementer: una salida lleva a In review, que no existe',
    ])
  })

  it('reports a Project the runner does not read once, not per card', () => {
    const source = { kind: 'project' as const, owner: 'o', number: 99 }
    expect(validateFlow(input({ source }), { catalog, others: [] })).toEqual([
      'El Project o#99 no está en este runner',
    ])
  })

  it('rejects a card without its agent, an unknown column or agent and a repeated agent', () => {
    const calls = agent('implementer', {
      exits: [{ name: 'review', effects: [{ kind: 'agent', agent: 'ghost' }] }],
    })
    const problems = validateFlow(
      input({ board: board([card('reviewer', 'nope')], [calls, agent('implementer')]) }),
      { catalog, others: [] },
    )
    expect(problems).toEqual([
      'Hay un agente repetido',
      'La tarjeta de reviewer no tiene su agente',
      'reviewer: la columna nope no existe',
      'implementer: la salida review llama a ghost, que no existe',
    ])
  })

  it('does not check an exit left by hand: it travels as it was read', () => {
    const manual = agent('implementer', {
      exits: [
        {
          name: 'done',
          effects: [{ kind: 'move', column: 'Somewhere' }],
          manual: 'una pausa',
          route: { to: 'end' },
        },
      ],
    })
    expect(
      validateFlow(input({ board: board([card('implementer', 'In progress')], [manual]) }), {
        catalog,
        others: [],
      }),
    ).toEqual([])
  })

  it('accepts an own agent only with a prompt', () => {
    const own = agent('custom-1', { prompt: 'Actualizá el README.' })
    expect(
      validateFlow(input({ board: board([card('custom-1', 'Todo')], [own]) }), {
        catalog,
        others: [],
      }),
    ).toEqual([])
    expect(
      validateFlow(
        input({ board: board([card('custom-2', 'Todo')], [agent('custom-2', { prompt: '  ' })]) }),
        { catalog, others: [] },
      ),
    ).toEqual(['custom-2: le falta el prompt'])
  })
})
