import { describe, expect, it } from 'bun:test'
import { createEvent, EventBus, type PipelineExecutionContext } from '@ia-flow/agent-engine'
import type { AssistantProposal, InboxItem, InboxProject } from '@ia-flow/shared'
import { AssistantDesk, slackRequesterOf } from './AssistantDesk.js'
import { type AssistantBackend, AssistantSession } from './AssistantSession.js'
import type { SlackRequester } from './slack/SlackProposals.js'

const item: InboxItem = {
  ref: 'acme/api#7',
  project_id: 'acme',
  title: 'Login con SSO',
  url: 'https://github.com/acme/api/issues/7',
  group: 'need',
  kind: 'doubt',
  status: 'Refine',
  labels: ['blocked'],
  why: 'esperando el PRD',
  since: '2026-12-01T10:00:00Z',
  actions: ['comment'],
}

const project: InboxProject = {
  id: 'acme',
  board: { owner: 'acme', number: 1 },
  url: 'u',
  board_url: 'u',
  statuses: ['Todo', 'Refine', 'Build'],
}

function backend(available = true) {
  const published: Array<{ proposal: AssistantProposal; requester: SlackRequester }> = []
  const value = {
    inbox: {
      inbox: async () => ({ items: [item], projects: [project] }),
      item: async (ref: string) => (ref === item.ref ? item : undefined),
    },
    slackProposals: {
      available,
      publish: async (proposal: AssistantProposal, requester: SlackRequester) => {
        published.push({ proposal, requester })
        return 'publicada'
      },
    },
  } as unknown as AssistantBackend
  return { value, published }
}

const ALICE: SlackRequester = { channel: 'D1', threadTs: '40.1', user: 'UALICE' }

describe('an assistant session that came from Slack', () => {
  it('publishes a task action and board changes in Slack instead of refusing them', async () => {
    const b = backend()
    const session = new AssistantSession({ kind: 'general' }, b.value, () => {}, {
      agent: 'assistant',
      slack: ALICE,
    })
    expect(
      await session.propose({ ref: 'acme/api#7', action: 'comment', comment: 'ok', reason: 'r' }),
    ).toBe('publicada')
    expect(await session.board.move({ ref: 'acme/api#7', status: 'Build', reason: 'r' })).toBe(
      'publicada',
    )
    expect(await session.board.labels({ ref: 'acme/api#7', remove: ['blocked'] })).toBe('publicada')
    expect(b.published.map((p) => p.requester)).toEqual([ALICE, ALICE, ALICE])
    expect(b.published.map((p) => ('kind' in p.proposal ? p.proposal.kind : 'action'))).toEqual([
      'action',
      'move',
      'labels',
    ])
  })

  it('still validates before publishing: a column that does not exist is never proposed', async () => {
    const b = backend()
    const session = new AssistantSession({ kind: 'general' }, b.value, () => {}, {
      agent: 'assistant',
      slack: ALICE,
    })
    await expect(session.board.move({ ref: 'acme/api#7', status: 'Nope' })).rejects.toThrow(
      /no es una columna/,
    )
    expect(b.published).toEqual([])
  })

  it('without Slack (a pipeline of a task) or without where to publish, it still refuses', async () => {
    const off = backend(false)
    const slackOff = new AssistantSession({ kind: 'general' }, off.value, () => {}, {
      agent: 'assistant',
      slack: ALICE,
    })
    await expect(slackOff.board.move({ ref: 'acme/api#7', status: 'Build' })).rejects.toThrow(
      /Fuera de una conversación/,
    )
    const pipeline = new AssistantSession({ kind: 'general' }, backend().value, () => {}, {
      agent: 'retrospective',
    })
    await expect(
      pipeline.propose({ ref: 'acme/api#7', action: 'comment', comment: 'x' }),
    ).rejects.toThrow(/Fuera de una conversación/)
  })
})

const ctx = (type: string, payload: Record<string, unknown>): PipelineExecutionContext => ({
  event: createEvent(type, payload),
  steps: {},
  bus: new EventBus(),
  pipelineId: 'p',
})

describe('slackRequesterOf', () => {
  it('reads a person who wrote in Slack: a message or a comment that came through a thread', () => {
    expect(
      slackRequesterOf(ctx('slack.message', { channel: 'D1', author: 'UALICE', ts: '40.1' }).event),
    ).toEqual({ channel: 'D1', user: 'UALICE', threadTs: '40.1' })
    expect(
      slackRequesterOf(
        ctx('issue_comment', { slack: { channel: 'C1', author: 'UBOB', threadTs: '9.0' } }).event,
      ),
    ).toEqual({ channel: 'C1', user: 'UBOB', threadTs: '9.0' })
  })

  it('nothing from a bot, a click, or a comment from GitHub', () => {
    expect(
      slackRequesterOf(
        ctx('slack.message', { channel: 'C1', author: 'UB', ts: '1', authorIsBot: true }).event,
      ),
    ).toBeUndefined()
    expect(
      slackRequesterOf(ctx('slack.action', { channel: 'C1', user: 'U1', messageTs: '1' }).event),
    ).toBeUndefined()
    expect(slackRequesterOf(ctx('issue_comment', { comment: { body: 'x' } }).event)).toBeUndefined()
  })

  it('the desk gives a Slack message its requester', async () => {
    const desk = new AssistantDesk()
    const b = backend()
    desk.connect(b.value)
    const session = desk.sessionFor(
      ctx('slack.message', { channel: 'D1', author: 'UALICE', ts: '40.1' }),
      'assistant',
    )
    expect(session.origin?.slack).toEqual({ channel: 'D1', user: 'UALICE', threadTs: '40.1' })
  })
})
