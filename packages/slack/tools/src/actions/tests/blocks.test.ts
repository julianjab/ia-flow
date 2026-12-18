import { createEvent, EventBus, type PipelineExecutionContext } from '@ia-flow/agent-engine'
import { SlackClient } from '@ia-flow/slack-api'
import { describe, expect, it, vi } from 'vitest'
import { parseBlocks, SlackPostMessageAction } from '../SlackPostMessageAction.js'
import { SlackUpdateMessageAction } from '../SlackUpdateMessageAction.js'

const ctx = (): PipelineExecutionContext => ({
  event: createEvent('e', {}),
  steps: {},
  bus: new EventBus(),
  pipelineId: 'p',
})

function fakeSlack() {
  const calls: Array<{ url: string; body: Record<string, unknown> }> = []
  const fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, body: init?.body ? JSON.parse(String(init.body)) : {} })
    return new Response(
      JSON.stringify({
        ok: true,
        channel: 'C1',
        ts: '1700000000.000300',
        permalink: 'https://x/p3',
      }),
    )
  })
  return { client: new SlackClient({ token: 't', fetchImpl: fetchImpl as never }), calls }
}

const BUTTONS = [
  {
    type: 'actions',
    elements: [
      { type: 'button', action_id: 'pick_build', text: { type: 'plain_text', text: 'Build' } },
    ],
  },
]

describe('parseBlocks', () => {
  it('takes a list or its JSON (from a template), and nothing when empty', () => {
    expect(parseBlocks(BUTTONS)).toEqual(BUTTONS)
    expect(parseBlocks(JSON.stringify(BUTTONS))).toEqual(BUTTONS)
    expect(parseBlocks(undefined)).toBeUndefined()
    expect(parseBlocks('')).toBeUndefined()
  })

  it('refuses what is not a list of blocks, too many, or a runner action_id at any depth', () => {
    expect(() => parseBlocks('{"type":"section"}')).toThrow(/lista de bloques/)
    expect(() => parseBlocks([1])).toThrow(/lista de bloques/)
    expect(() => parseBlocks(Array.from({ length: 51 }, () => ({ type: 'divider' })))).toThrow(/50/)
    const forged = [
      {
        type: 'actions',
        elements: [{ type: 'button', action_id: 'ia-flow.proposal', value: 'x' }],
      },
    ]
    expect(() => parseBlocks(forged)).toThrow(/son del runner/)
  })
})

describe('slack_post_message with blocks', () => {
  it('posts the blocks with the text as summary', async () => {
    const { client, calls } = fakeSlack()
    await new SlackPostMessageAction(client)
      .asTool(ctx())
      .handler({ channel: 'C1', text: '¿A qué columna?', blocks: BUTTONS })
    expect(calls[0]?.body).toMatchObject({
      channel: 'C1',
      text: '¿A qué columna?',
      blocks: BUTTONS,
    })
  })
})

describe('slack_update_message', () => {
  it('replaces the message, dropping the buttons when no blocks are given', async () => {
    const { client, calls } = fakeSlack()
    const action = new SlackUpdateMessageAction(client)
    expect(action.sideEffects).toBe('write')
    await action
      .asTool(ctx())
      .handler({ channel: 'C1', ts: '1700000000.000300', text: 'Elegido: Build' })
    expect(calls[0]?.url).toContain('chat.update')
    expect(calls[0]?.body).toEqual({
      channel: 'C1',
      ts: '1700000000.000300',
      text: 'Elegido: Build',
      blocks: [],
    })
  })

  it('with origin, only the message of the click', async () => {
    const { client, calls } = fakeSlack()
    const action = new SlackUpdateMessageAction(client, {
      origin: () => ({ channel: 'C1', ts: '1700000000.000300' }),
    }).asTool(ctx())
    await expect(
      action.handler({ channel: 'C1', ts: '1700000000.000400', text: 'x' }),
    ).rejects.toThrow(/sólo podés editar/)
    await expect(
      action.handler({ channel: 'C2', ts: '1700000000.000300', text: 'x' }),
    ).rejects.toThrow(/sólo podés editar/)
    const none = new SlackUpdateMessageAction(client, { origin: () => undefined }).asTool(ctx())
    await expect(
      none.handler({ channel: 'C1', ts: '1700000000.000300', text: 'x' }),
    ).rejects.toThrow()
    expect(calls).toEqual([])
    await action.handler({ channel: 'C1', ts: '1700000000.000300', text: 'ok' })
    expect(calls).toHaveLength(1)
  })

  it('never edits a protected message (a proposal of the runner)', async () => {
    const { client, calls } = fakeSlack()
    const action = new SlackUpdateMessageAction(client, {
      protectedMessage: (channel, ts) => channel === 'C1' && ts === '1700000000.000300',
    }).asTool(ctx())
    await expect(
      action.handler({ channel: 'C1', ts: '1700000000.000300', text: '✅ Confirmada por @alice' }),
    ).rejects.toThrow(/es del runner/)
    expect(calls).toEqual([])
    await action.handler({ channel: 'C1', ts: '1700000000.000400', text: 'otro' })
    expect(calls).toHaveLength(1)
  })

  it('refuses a channel or a ts that is not of Slack', async () => {
    const { client, calls } = fakeSlack()
    const action = new SlackUpdateMessageAction(client).asTool(ctx())
    await expect(
      action.handler({ channel: 'general', ts: '1700000000.000300', text: 'x' }),
    ).rejects.toThrow()
    await expect(action.handler({ channel: 'C1', ts: '3.0', text: 'x' })).rejects.toThrow()
    expect(calls).toEqual([])
  })
})
