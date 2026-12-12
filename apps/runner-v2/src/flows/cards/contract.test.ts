import { describe, expect, it } from 'bun:test'
import type { AgentDoc, PipelineDoc } from '@ia-flow/agent-engine-definitions'
import { type CardCondition, CardConditionSchema, ReadCardsSchema } from '@ia-flow/shared'
import type { ConditionRow } from './card.js'
import { compileCards } from './compileCards.js'
import { agentForm, pipelineForm } from './equivalent.js'
import { readCards } from './readCards.js'

// Una condición de la tarjeta es una fila del `when` del engine, y al revés.
const toEngine = (row: CardCondition): ConditionRow => row
const toCard = (row: ConditionRow): CardCondition => row

const writes = (action: string) => action !== 'issue_body'

const pipelines: PipelineDoc[] = [
  {
    id: 'build',
    on: ['issue.status_changed'],
    when: [
      { field: 'item.type', op: 'eq', value: 'bug' },
      { field: 'item.labels', op: 'contains', value: 'urgent', logic: 'or' },
      { field: 'item.status', op: 'eq', value: 'Build' },
      { field: 'fieldName', op: 'notIn', value: ['Reviewers'] },
    ],
    exclusive: true,
    firstMatch: true,
    do: [
      { agent: 'dev', when: [{ field: 'repo', op: 'eq', value: 'web' }], brief: 'Web.' },
      { agent: 'triage', whenText: { text: 'Es código.' } },
    ],
  },
  {
    id: 'ci',
    on: ['check_suite', 'workflow_run'],
    when: [{ field: 'conclusion', op: 'eq', value: 'failure' }],
    maxRuns: { max: 2, onExhausted: [{ action: 'post_notice' }] },
    do: [{ agent: 'dev' }],
  },
]

const agents: AgentDoc[] = [
  {
    id: 'dev',
    providers: [{ id: 'remote', when: [{ field: 'repo', op: 'eq', value: 'web' }] }, { id: 'api' }],
    prompt: 'Construí.',
    actions: ['issue_body', { action: 'run_shell', allowWrite: true, options: { allow: ['ls'] } }],
    routes: {
      done: {
        when: 'Listo.',
        to: [
          { action: 'publish_branch' },
          { action: 'ensure_pull_request' },
          {
            pause: 'wait-ci',
            branches: {
              green: {
                on: ['check_suite', 'workflow_run'],
                when: [{ field: 'task.ci', op: 'eq', value: 'success' }],
                to: { action: 'update_issue', with: { status: 'Review' } },
              },
            },
            timeout: { after: '30m', to: { action: 'update_issue', with: { status: 'Review' } } },
          },
        ],
      },
      stuck: { to: { action: 'post_notice', with: { summary: 'x' } } },
    },
    report: { action: 'post_comment' },
  },
  { id: 'triage', prompt: 'Mirá.', routes: { done: { to: 'end' } } },
]

describe('el contrato de la tarjeta (ReadCardsSchema)', () => {
  it('lo que lee el runner pasa por el wire tal cual', () => {
    const read = readCards(agents, pipelines, writes)
    const wire = JSON.parse(JSON.stringify(read))

    expect(read.manual).toEqual([])
    expect(ReadCardsSchema.parse(wire)).toEqual(wire)
  })

  it('lo que vuelve de la web se escribe igual que lo leído', () => {
    const read = ReadCardsSchema.parse(
      JSON.parse(JSON.stringify(readCards(agents, pipelines, writes))),
    )
    const back = compileCards(read, writes)

    expect(back.pipelines.map(pipelineForm).sort()).toEqual(pipelines.map(pipelineForm).sort())
    expect(back.agents.map(agentForm)).toEqual(agents.map(agentForm))
  })

  it('rechaza una tarjeta mal armada', () => {
    const bad = {
      cards: [{ agent: 'dev', place: { column: '' }, runs: [] }],
      agents: [],
      manual: [],
    }
    expect(ReadCardsSchema.safeParse(bad).success).toBe(false)
    // Como el engine: un `any` no lleva `logic` adentro y una clave de más no se tira callada.
    expect(
      CardConditionSchema.safeParse({ any: [{ field: 'a', op: 'exists', logic: 'or' }] }).success,
    ).toBe(false)
    expect(CardConditionSchema.safeParse({ field: 'a', op: 'exists', extra: 1 }).success).toBe(
      false,
    )
    expect(toEngine({ any: [{ field: 'a', op: 'exists' }] })).toEqual(
      toCard({ any: [{ field: 'a', op: 'exists' }] }),
    )
  })
})
