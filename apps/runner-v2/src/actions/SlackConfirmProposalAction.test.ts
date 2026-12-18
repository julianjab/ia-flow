import { describe, expect, it } from 'bun:test'
import { createEvent, EventBus, type PipelineExecutionContext } from '@ia-flow/agent-engine'
import { clickedMessageOf, slackOriginOf } from './builtin/slack.js'
import { SlackConfirmProposalAction } from './SlackConfirmProposalAction.js'

const ctx = (type: string, payload: Record<string, unknown>): PipelineExecutionContext => ({
  event: createEvent(type, payload),
  steps: {},
  bus: new EventBus(),
  pipelineId: 'p',
})

const CLICK = {
  actionId: 'ia-flow.proposal.confirm',
  value: 'v',
  user: 'U1',
  channel: 'C1',
  messageTs: '5.5',
  actionTs: '9.9',
  threadTs: '4.4',
}

function action() {
  const clicks: unknown[] = []
  return {
    clicks,
    action: new SlackConfirmProposalAction({
      click: async (click) => {
        clicks.push(click)
        return 'done'
      },
    }),
  }
}

describe('slack_confirm_proposal', () => {
  it('passes only the raw click to the proposals, and takes no input', async () => {
    const t = action()
    expect(t.action.sideEffects).toBe('write')
    expect(await t.action.execute({}, ctx('slack.action', { ...CLICK, element: 'button' }))).toBe(
      'done',
    )
    expect(t.clicks).toEqual([CLICK])
    expect(() => t.action.input.parse({ value: 'otro' })).toThrow()
  })

  it('ignores buttons that are not of a proposal, and incomplete clicks', async () => {
    const t = action()
    expect(await t.action.execute({}, ctx('slack.action', { ...CLICK, actionId: 'pick' }))).toBe(
      'ignored',
    )
    expect(await t.action.execute({}, ctx('slack.action', { ...CLICK, value: '' }))).toBe('ignored')
    expect(t.clicks).toEqual([])
  })

  it('only runs on a slack.action', async () => {
    await expect(action().action.execute({}, ctx('slack.message', CLICK))).rejects.toThrow(
      /slack.action/,
    )
  })
})

describe('the message of a click', () => {
  it('is the one with the button, and replies go to its thread', () => {
    expect(clickedMessageOf(ctx('slack.action', CLICK).event)).toEqual({ channel: 'C1', ts: '5.5' })
    expect(clickedMessageOf(ctx('slack.message', CLICK).event)).toBeUndefined()
    const { threadTs: _, ...loose } = CLICK
    expect(slackOriginOf(ctx('slack.action', loose).event)).toEqual({
      channel: 'C1',
      threadTs: '5.5',
      isDm: false,
    })
  })
})
