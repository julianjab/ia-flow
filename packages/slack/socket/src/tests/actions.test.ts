import { describe, expect, it } from 'vitest'
import { parseSlackBlockActions } from '../actions.js'

const payload = (overrides: Record<string, unknown> = {}, actions?: unknown[]) => ({
  type: 'block_actions',
  user: { id: 'U1', team_id: 'T1' },
  container: { type: 'message', channel_id: 'C1', message_ts: '5.5', thread_ts: '4.4' },
  response_url: 'https://hooks.slack.com/actions/T1/1/abc',
  trigger_id: 'tr1',
  actions: actions ?? [
    { type: 'button', action_id: 'ia-flow.proposal', block_id: 'b1', value: 'v', action_ts: '9.9' },
  ],
  ...overrides,
})

describe('parseSlackBlockActions', () => {
  it('reads a button click in a thread', () => {
    expect(parseSlackBlockActions(payload())).toEqual([
      {
        kind: 'block_action',
        actionId: 'ia-flow.proposal',
        value: 'v',
        element: 'button',
        blockId: 'b1',
        user: 'U1',
        teamId: 'T1',
        channel: 'C1',
        messageTs: '5.5',
        threadTs: '4.4',
        actionTs: '9.9',
        isDm: false,
        responseUrl: 'https://hooks.slack.com/actions/T1/1/abc',
        triggerId: 'tr1',
      },
    ])
  })

  it('reads the selected option of a static_select, and marks a DM', () => {
    const [event] = parseSlackBlockActions(
      payload({ container: { type: 'message', channel_id: 'D9', message_ts: '5.5' } }, [
        {
          type: 'static_select',
          action_id: 'pick',
          selected_option: { value: 'Build' },
          action_ts: '1.0',
        },
      ]),
    )
    expect(event).toMatchObject({ element: 'static_select', value: 'Build', isDm: true })
    expect(event?.threadTs).toBeUndefined()
  })

  it('drops other interactions, non-message containers, unsupported elements and the bot', () => {
    expect(parseSlackBlockActions({ type: 'view_submission' })).toEqual([])
    expect(parseSlackBlockActions(payload({ container: { type: 'view', view_id: 'V1' } }))).toEqual(
      [],
    )
    expect(
      parseSlackBlockActions(payload({}, [{ type: 'datepicker', action_id: 'd', action_ts: '1' }])),
    ).toEqual([])
    expect(
      parseSlackBlockActions(payload({}, [{ type: 'button', action_id: 'a', action_ts: '1' }])),
    ).toEqual([])
    expect(parseSlackBlockActions(payload(), { botUserId: 'U1' })).toEqual([])
    expect(parseSlackBlockActions(null)).toEqual([])
  })
})
