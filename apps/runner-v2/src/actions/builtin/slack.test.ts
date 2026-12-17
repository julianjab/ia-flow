import { describe, expect, it } from 'bun:test'
import { createEvent } from '@ia-flow/agent-engine'
import { slackOriginOf } from './slack.js'

describe('slackOriginOf', () => {
  it('a raw slack.* message: its channel, its thread (or itself) and whether it is a DM', () => {
    expect(
      slackOriginOf(
        createEvent('slack.message', { channel: 'C1', ts: '2.0', threadTs: '1.0', isDm: false }),
      ),
    ).toEqual({ channel: 'C1', threadTs: '1.0', isDm: false })
    expect(
      slackOriginOf(createEvent('slack.message', { channel: 'D1', ts: '3.0', isDm: true })),
    ).toEqual({ channel: 'D1', threadTs: '3.0', isDm: true })
  })

  it('a comment that came through a Slack thread: the thread it came from', () => {
    expect(
      slackOriginOf(
        createEvent('issue_comment', {
          source: 'slack',
          slack: { channel: 'C1', threadTs: '1.0', ts: '2.0' },
        }),
      ),
    ).toEqual({ channel: 'C1', threadTs: '1.0' })
  })

  it('anything else did not come from Slack', () => {
    expect(slackOriginOf(createEvent('issue_comment', { body: 'hola' }))).toBeUndefined()
    expect(slackOriginOf(createEvent('assistant.request', { session: 's1' }))).toBeUndefined()
  })
})
