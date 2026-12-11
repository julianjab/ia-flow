import { describe, expect, it } from 'bun:test'
import {
  AgentDoc,
  type PipelineDoc,
  PipelineDoc as PipelineSchema,
} from '@ia-flow/agent-engine-definitions'
import type { AgentCard, CardAgent, CardRun } from './card.js'
import { compileCards } from './compileCards.js'
import { compilePipelines } from './compilePipelines.js'
import { agentForm, pipelineForm } from './equivalent.js'
import { readCards } from './readCards.js'

const writes = (action: string) => action !== 'issue_body'

const build: PipelineDoc = {
  id: 'build',
  name: 'Build → el implementer',
  on: ['issue.status_changed', 'issue.unblocked'],
  when: [
    { field: 'item.type', op: 'neq', value: 'epic' },
    { field: 'item.blocked', op: 'neq', value: true, logic: 'or' },
    { field: 'item.status', op: 'in', value: ['Build', 'Fix'] },
  ],
  scope: { projectId: 'demo' },
  position: 20,
  exclusive: true,
  firstMatch: true,
  ifRunning: 'interrupt',
  do: [
    {
      agent: 'web-dev',
      when: [
        { field: 'item.status', op: 'eq', value: 'Build' },
        { field: 'repo', op: 'eq', value: 'web' },
      ],
      brief: 'Construí la web.',
    },
    { agent: 'dev', whenText: 'Es código.', brief: 'Construí.' },
  ],
}

const ciRed: PipelineDoc = {
  id: 'ci-red',
  on: ['check_suite', 'workflow_run'],
  when: [
    { field: 'action', op: 'eq', value: 'completed' },
    { field: 'conclusion', op: 'eq', value: 'failure' },
  ],
  maxRuns: { max: 2, onExhausted: [{ action: 'update_issue', with: { addLabels: ['blocked'] } }] },
  do: [{ agent: 'dev' }],
}

const childMoved: PipelineDoc = {
  id: 'child-moved',
  on: ['issue.child_status_changed'],
  when: [
    { field: 'to', op: 'eq', value: 'Done' },
    { field: 'item.status', op: 'eq', value: 'Build' },
  ],
  do: [{ agent: 'dev' }],
}

const dev: AgentDoc = {
  id: 'dev',
  provider: 'anthropic-api',
  providerConfig: { model: 'x' },
  prompt: 'Construí {{task.title}}.',
  actions: ['issue_body', 'run_shell', { action: 'bash_run', options: { allow: ['ls'] } }],
  routes: {
    done: {
      when: 'Pusheaste.',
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
    epic: {
      when: 'Es una épica.',
      to: { action: 'update_issue', with: { fields: { Kind: 'Epic' } } },
    },
    gone: { to: [{ action: 'update_issue', with: { state: 'closed' } }, 'end'] },
    stuck: { to: { action: 'post_notice' } },
    nothing: { to: 'end' },
  },
  report: { action: 'post_comment' },
}

describe('compileCards: la vuelta de lo que se leyó', () => {
  it('cada pipeline que entra como tarjeta vuelve a significar lo mismo', () => {
    const read = readCards([dev], [build, ciRed, childMoved], writes)
    const back = compileCards(read, writes)

    expect(read.manual).toEqual([])
    // El orden de las pipelines no cuenta: lo decide su `position`.
    expect(back.pipelines.map(pipelineForm).sort()).toEqual(
      [build, ciRed, childMoved].map(pipelineForm).sort(),
    )
    for (const doc of back.pipelines) expect(PipelineSchema.safeParse(doc).success).toBe(true)
  })

  it('el agente vuelve igual, con los efectos nuevos como básicos', () => {
    const read = readCards([dev], [], writes)
    const [agent] = read.agents

    expect(agent.exits.filter((exit) => exit.manual).map((exit) => exit.name)).toEqual(['stuck'])
    expect(agent.exits.find((exit) => exit.name === 'done')?.effects).toEqual([
      { kind: 'deliver_pr', then: 'Review', timeout: '30m' },
    ])
    const [doc] = compileCards(read, writes).agents
    expect(agentForm(doc)).toBe(agentForm(dev))
    expect(AgentDoc.safeParse(doc).success).toBe(true)
  })

  it('la columna de un paso más angosta que la de la pipeline queda en el paso', () => {
    const [back] = compileCards(readCards([], [build], writes), writes).pipelines

    expect(back.when?.[0]).toEqual({ field: 'item.status', op: 'in', value: ['Build', 'Fix'] })
    expect(back.do[0].when).toEqual([
      { field: 'item.status', op: 'eq', value: 'Build' },
      { field: 'repo', op: 'eq', value: 'web' },
    ])
    expect(back.do[1].when).toBeUndefined()
  })

  it('`to` fuera de un cambio de estado de la card es una condición, no la columna', () => {
    const [card] = readCards([], [childMoved], writes).cards

    expect(card.place).toEqual({ column: 'Build' })
    expect(card.runs[0].conditions.pipeline).toEqual([{ field: 'to', op: 'eq', value: 'Done' }])
  })

  it('lo que no vuelve igual queda a mano: dos campos de columna en uno', () => {
    const both: PipelineDoc = {
      id: 'both',
      on: ['issue.status_changed'],
      when: [
        { field: 'to', op: 'eq', value: 'Build' },
        { field: 'item.status', op: 'eq', value: 'Build' },
      ],
      do: [{ agent: 'dev' }],
    }

    expect(readCards([], [both], writes).manual).toEqual([
      {
        kind: 'pipeline',
        id: 'both',
        reasons: ['al volver a escribirla no significaría lo mismo'],
      },
    ])
  })
})

const run = (over: Partial<CardRun>): CardRun => ({
  order: 0,
  triggers: ['arrive'],
  conditions: { pipeline: [], step: [] },
  grouped: false,
  judge: {},
  filters: { column: 'item.status' },
  advanced: {},
  ...over,
})

describe('compilePipelines: una vía nueva', () => {
  it('una pipeline firstMatch por lugar × disparadores, en el orden de la columna', () => {
    const cards: AgentCard[] = [
      { agent: 'web-dev', place: { column: 'En curso' }, runs: [run({ order: 0, brief: 'Web.' })] },
      { agent: 'dev', place: { column: 'En curso' }, runs: [run({ order: 1 })] },
    ]

    const [doc] = compilePipelines(cards)
    expect(doc).toEqual({
      id: 'en-curso-arrive',
      on: ['issue.status_changed'],
      when: [{ field: 'item.status', op: 'eq', value: 'En curso' }],
      exclusive: true,
      ifRunning: 'interrupt',
      interruptOn: [{ on: ['issue.status_changed'] }],
      firstMatch: true,
      do: [{ agent: 'web-dev', brief: 'Web.' }, { agent: 'dev' }],
    })
    expect(PipelineSchema.safeParse(doc).success).toBe(true)
  })

  it('en cualquier columna (D5): sin filtro de columna, con el eco del generador', () => {
    const [doc] = compilePipelines(
      [
        {
          agent: 'dev',
          place: { anywhere: true },
          runs: [run({ triggers: ['comment', 'card_edited'] })],
        },
      ],
      { echoFields: ['Working'] },
    )

    expect(doc.id).toBe('anywhere-card-edited-comment')
    expect(doc.on).toEqual(['projects_v2_item.edited', 'issue_comment'])
    expect(doc.when?.map((row) => ('field' in row ? row.field : '?'))).toEqual([
      'action',
      'body',
      'author',
      'fieldName',
    ])
    expect(doc.when?.at(-1)).toMatchObject({ value: ['Working'] })
    expect(doc).toMatchObject({ exclusive: true, ifQueued: 'keep' })
  })

  it('tarjetas de una pipeline que no coinciden en cuándo corre: error, no adivina', () => {
    const cards: AgentCard[] = [
      { agent: 'a', place: { column: 'X' }, runs: [run({ pipeline: 'p' })] },
      {
        agent: 'b',
        place: { column: 'X' },
        runs: [run({ pipeline: 'p', order: 1, triggers: ['comment'] })],
      },
    ]

    expect(() => compilePipelines(cards)).toThrow(/pipeline p: sus tarjetas no coinciden/)
  })
})

describe('compileCards: qué puede usar', () => {
  it('marcar o desmarcar escritura cambia allowWrite, sólo en lo que escribe', () => {
    const [agent] = readCards([dev], [], writes).agents
    const edited: CardAgent = {
      ...agent,
      uses: agent.uses.map((use) => ({ ...use, write: true })),
    }

    const [doc] = compileCards({ cards: [], agents: [edited] }, writes).agents
    expect(doc.actions).toEqual([
      'issue_body',
      { action: 'run_shell', allowWrite: true },
      { action: 'bash_run', options: { allow: ['ls'] }, allowWrite: true },
    ])
  })
})

describe('compileCards: lo que no se puede escribir igual', () => {
  it('pasos con eco o campo de columna propios: a mano, sin tumbar la lectura', () => {
    const pipelines: PipelineDoc[] = [
      {
        id: 'p',
        on: ['issue_comment'],
        firstMatch: true,
        do: [
          { agent: 'a', when: [{ field: 'author', op: 'matches', value: '^(?!.*\\[bot\\]$)' }] },
          { agent: 'b' },
        ],
      },
      {
        id: 'q',
        on: ['issue.status_changed'],
        firstMatch: true,
        do: [
          { agent: 'a', when: [{ field: 'item.status', op: 'eq', value: 'A' }] },
          { agent: 'b', when: [{ field: 'to', op: 'eq', value: 'B' }] },
        ],
      },
    ]

    const read = readCards([], pipelines, writes)
    expect(read.manual.map((piece) => piece.id)).toEqual(['q'])
    expect(compileCards(read, writes).pipelines.map(pipelineForm)).toEqual([
      pipelineForm(pipelines[0]),
    ])
  })

  it('dos mudanzas o una label que entra y sale son dos update_issue', () => {
    const twice: AgentDoc = {
      id: 'twice',
      prompt: '',
      routes: {
        hop: {
          to: [
            { action: 'update_issue', with: { status: 'A' } },
            { action: 'update_issue', with: { status: 'B' } },
          ],
        },
        flip: {
          to: [
            { action: 'update_issue', with: { addLabels: ['x'] } },
            { action: 'update_issue', with: { removeLabels: ['x'] } },
          ],
        },
      },
    }

    const read = readCards([twice], [], writes)
    expect(read.manual).toEqual([])
    expect(compileCards(read, writes).agents[0].routes).toEqual(twice.routes)
  })

  it('dos update_issue que se podrían juntar no se dan por iguales a uno: a mano', () => {
    const split: AgentDoc = {
      id: 'split',
      prompt: '',
      routes: {
        done: {
          to: [
            { action: 'update_issue', with: { status: 'A' } },
            { action: 'update_issue', with: { addLabels: ['x'] } },
          ],
        },
      },
    }

    expect(readCards([split], [], writes).manual).toEqual([
      { kind: 'agent', id: 'split', reasons: ['al volver a escribirla no significaría lo mismo'] },
    ])
  })

  it('apagar una que escribe con allowWrites: deja de valer y las demás llevan allowWrite', () => {
    const all: AgentDoc = {
      id: 'all',
      prompt: '',
      allowWrites: true,
      actions: ['run_shell', 'post'],
    }
    const [agent] = readCards([all], [], writes).agents
    const edited: CardAgent = {
      ...agent,
      uses: agent.uses.map((use) => ({ ...use, write: use.action === 'post' })),
    }

    const [doc] = compileCards({ cards: [], agents: [edited] }, writes).agents
    expect(doc.allowWrites).toBeUndefined()
    expect(doc.actions).toEqual(['run_shell', { action: 'post', allowWrite: true }])
    expect(compileCards({ cards: [], agents: [agent] }, writes).agents[0]).toMatchObject({
      allowWrites: true,
      actions: ['run_shell', 'post'],
    })
  })
})
