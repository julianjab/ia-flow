import { describe, expect, it } from 'bun:test'
import type { AgentDoc, PipelineDoc } from '@ia-flow/agent-engine-definitions'
import { coverageReport } from './coverage.js'
import { readCards } from './readCards.js'

const BOT_COMMENT = '^(?![\\s\\S]*<!-- ia-flow:)'
const NOT_BOT = '^(?!.*\\[bot\\]$)'

const plan: PipelineDoc = {
  id: 'plan',
  on: ['issue.status_changed', 'projects_v2_item.edited'],
  when: [
    { field: 'item.status', op: 'eq', value: 'Plan' },
    { field: 'fieldName', op: 'notIn', value: ['Reviewers'] },
    { field: 'item.blocked', op: 'neq', value: true },
  ],
  exclusive: true,
  firstMatch: true,
  ifRunning: 'interrupt',
  do: [
    {
      agent: 'web-planner',
      when: [{ field: 'repo', op: 'in', value: ['web'] }],
      brief: 'Planeá la web.',
    },
    { agent: 'planner', brief: 'Planeá.' },
  ],
}

const comment: PipelineDoc = {
  id: 'comment',
  on: ['issue_comment'],
  when: [
    { field: 'action', op: 'eq', value: 'created' },
    { field: 'body', op: 'matches', value: BOT_COMMENT },
    { field: 'author', op: 'matches', value: NOT_BOT },
    { field: 'item.status', op: 'in', value: ['Plan', 'Done'] },
  ],
  ifQueued: 'keep',
  whenText: 'El comentario pide un cambio.',
  do: [{ agent: 'planner' }],
}

const planner: AgentDoc = {
  id: 'planner',
  prompt: 'Planeá {{task.title}}.',
  provider: 'anthropic-api',
  actions: ['issue_body', { action: 'run_shell', allowWrite: true, options: { allow: ['ls'] } }],
  routes: {
    done: {
      when: 'Dejaste el plan.',
      to: { action: 'update_issue', with: { status: 'Build', addLabels: ['planned'] } },
    },
    doubt: { when: 'Falta un dato.', to: [{ agent: 'asker' }, 'end'] },
    wait: { to: [{ pause: 'wait-ci' }] },
    maybe: { to: [{ action: 'update_issue', when: [], with: { status: 'Build' } }] },
  },
  injects: [{ on: ['issue_comment'] }],
}

describe('readCards', () => {
  const writes = (action: string) => action !== 'issue_body'

  it('un agente por paso, en la columna de la pipeline y con su orden', () => {
    const { cards } = readCards([], [plan], writes)

    expect(cards.map((card) => [card.agent, card.place, card.runs[0].order])).toEqual([
      ['web-planner', { column: 'Plan' }, 0],
      ['planner', { column: 'Plan' }, 1],
    ])
    expect(cards[0].runs[0]).toMatchObject({
      pipeline: 'plan',
      triggers: ['arrive', 'card_edited'],
      brief: 'Planeá la web.',
      judge: {},
      grouped: false,
      advanced: { exclusive: true, ifRunning: 'interrupt' },
    })
  })

  it('saca la columna y los filtros del eco de las condiciones', () => {
    const [webPlanner] = readCards([], [plan], writes).cards

    expect(webPlanner.runs[0].conditions).toEqual({
      pipeline: [{ field: 'item.blocked', op: 'neq', value: true }],
      step: [{ field: 'repo', op: 'in', value: ['web'] }],
    })
    expect(webPlanner.runs[0].filters).toEqual({
      column: 'item.status',
      echo: { pipeline: [{ field: 'fieldName', op: 'notIn', value: ['Reviewers'] }], step: [] },
    })
  })

  it('una pipeline sobre varias columnas es una tarjeta por columna, y un agente junta sus vías', () => {
    const { cards } = readCards([], [plan, comment], writes)
    const planners = cards.filter((card) => card.agent === 'planner')

    expect(planners.map((card) => card.place)).toEqual([{ column: 'Plan' }, { column: 'Done' }])
    expect(planners[0].runs.map((run) => run.pipeline)).toEqual(['plan', 'comment'])
    expect(planners[0].runs[1]).toMatchObject({
      triggers: ['comment'],
      judge: { pipeline: 'El comentario pide un cambio.' },
    })
    expect(planners[0].runs[1].conditions.pipeline).toEqual([])
  })

  it('sin filtro de estado, la tarjeta corre en cualquier columna (D5)', () => {
    const ci: PipelineDoc = {
      id: 'ci',
      on: ['check_suite', 'workflow_run'],
      when: [{ field: 'conclusion', op: 'eq', value: 'failure' }],
      do: [{ agent: 'fixer' }],
    }

    const [card] = readCards([], [ci], writes).cards
    expect(card).toMatchObject({ agent: 'fixer', place: { anywhere: true } })
    expect(card.runs[0].triggers).toEqual(['ci'])
  })

  it('las condiciones con «o» quedan como grupos', () => {
    const either: PipelineDoc = {
      ...plan,
      id: 'either',
      when: [
        { field: 'item.type', op: 'eq', value: 'bug' },
        { field: 'item.labels', op: 'contains', value: 'urgent', logic: 'or' },
        { field: 'item.status', op: 'eq', value: 'Plan' },
      ],
    }

    const [card] = readCards([], [either], writes).cards
    expect(card.runs[0].grouped).toBe(true)
    expect(card.runs[0].conditions.pipeline).toEqual([
      {
        any: [
          { field: 'item.type', op: 'eq', value: 'bug' },
          { field: 'item.labels', op: 'contains', value: 'urgent' },
        ],
      },
    ])
  })

  it('deja a mano lo que no es una tarjeta, con el motivo', () => {
    const pipelines: PipelineDoc[] = [
      { id: 'act', on: ['issue.status_changed'], do: [{ action: 'update_issue' }] },
      { id: 'both', on: ['issue.status_changed'], do: [{ agent: 'a' }, { agent: 'b' }] },
      {
        id: 'mixed',
        on: ['issue.status_changed'],
        when: [
          { field: 'item.type', op: 'eq', value: 'bug' },
          { field: 'item.status', op: 'eq', value: 'Plan', logic: 'or' },
        ],
        do: [{ agent: 'a' }],
      },
      { id: 'odd', on: ['issue.transferred'], do: [{ agent: 'a', input: { x: 1 } }] },
      {
        // `((a o b) y Plan y c) o d`: la columna no es una conjunción aunque no esté junto a un «o».
        id: 'later-or',
        on: ['issue.status_changed'],
        when: [
          { field: 'a', op: 'exists' },
          { field: 'b', op: 'exists', logic: 'or' },
          { field: 'item.status', op: 'eq', value: 'Plan' },
          { field: 'c', op: 'exists' },
          { field: 'd', op: 'exists', logic: 'or' },
        ],
        do: [{ agent: 'a' }],
      },
    ]

    const { cards, manual } = readCards([], pipelines, writes)
    expect(cards).toEqual([])
    expect(manual).toEqual([
      { kind: 'pipeline', id: 'act', reasons: ['corre un paso que no es un agente (action)'] },
      { kind: 'pipeline', id: 'both', reasons: ['varios pasos corren a la vez (sin firstMatch)'] },
      { kind: 'pipeline', id: 'mixed', reasons: ['el filtro item.status se combina con «o»'] },
      {
        kind: 'pipeline',
        id: 'odd',
        reasons: ['eventos sin tarjeta: issue.transferred', 'el paso de a lleva input'],
      },
      { kind: 'pipeline', id: 'later-or', reasons: ['el filtro item.status se combina con «o»'] },
    ])
  })

  it('lee del agente dónde corre, qué usa y sus salidas', () => {
    const [agent] = readCards([planner], [], writes).agents

    expect(agent.runsWhere).toBe('simple')
    expect(agent.uses.map(({ entry: _entry, ...use }) => use)).toEqual([
      { action: 'issue_body', write: false, configured: false },
      { action: 'run_shell', write: true, configured: true },
    ])
    expect(agent.prompt).toBe('Planeá {{task.title}}.')
    expect(agent.advanced).toEqual({ injects: [{ on: ['issue_comment'] }] })
    expect(agent.exits).toEqual([
      {
        name: 'done',
        when: 'Dejaste el plan.',
        effects: [
          { kind: 'move', column: 'Build' },
          { kind: 'labels', add: ['planned'], remove: [] },
        ],
      },
      {
        name: 'doubt',
        when: 'Falta un dato.',
        effects: [{ kind: 'agent', agent: 'asker' }, { kind: 'nothing' }],
      },
      {
        name: 'wait',
        effects: [{ kind: 'nothing' }],
        manual: 'un paso pause',
        route: planner.routes?.wait,
      },
      {
        name: 'maybe',
        effects: [{ kind: 'nothing' }],
        manual: 'un efecto con condición',
        route: planner.routes?.maybe,
      },
    ])
  })

  it('un provider elegido por condiciones es dónde corre condicional', () => {
    const conditional: AgentDoc = {
      id: 'x',
      prompt: '',
      providers: [
        { id: 'remote:*', when: [{ field: 'repo', op: 'eq', value: 'web' }] },
        { id: 'anthropic-api' },
      ],
    }

    const [agent] = readCards([conditional, { id: 'y', prompt: '' }], [], writes).agents
    expect(agent.runsWhere).toBe('conditional')
    expect(readCards([{ id: 'y', prompt: '' }], [], writes).agents[0].runsWhere).toBe('default')
  })
})

describe('coverageReport', () => {
  it('cuenta las pipelines que entran y nombra lo que queda a mano', () => {
    const act: PipelineDoc = { id: 'act', on: ['issue.status_changed'], do: [{ action: 'x' }] }
    const report = coverageReport(
      readCards([planner], [plan, act], () => true),
      2,
    )

    expect(report).toContain('Pipelines: 1/2 como tarjetas, 1 a mano')
    expect(report).toContain('- planner @ Plan')
    expect(report).toContain('- act: corre un paso que no es un agente (action)')
    expect(report).toContain('wait a mano (un paso pause)')
  })
})
