import { describe, expect, it, vi } from 'bun:test'
import { createEvent, EventBus, type PipelineExecutionContext } from '@ia-flow/agent-engine'
import { requestMessageOf, slackRequestIssueHooks } from './slackRequestIssue.js'

const PERMALINK = 'https://acme.slack.com/archives/C0DEV/p1700000000000100'
const ISSUE = {
  owner: 'acme',
  repo: 'tienda-web',
  number: 42,
  url: 'https://github.com/acme/tienda-web/issues/42',
}

const ctx = (type: string, payload: Record<string, unknown>): PipelineExecutionContext => ({
  event: createEvent(type, payload),
  steps: {},
  bus: new EventBus(),
  pipelineId: 'intake',
})

const request = () => ctx('slack.request', { channel: 'C0DEV', ts: '1700000000.000100' })

function slack(enabled = true) {
  return {
    enabled,
    permalink: vi.fn(async () => PERMALINK),
    postMessage: vi.fn(async () => ({ channel: 'C0DEV', ts: '1700000001.000200' })),
  }
}

describe('requestMessageOf', () => {
  it('is the message of a slack.request, and nothing for any other event', () => {
    expect(requestMessageOf(request())).toEqual({ channel: 'C0DEV', ts: '1700000000.000100' })
    expect(requestMessageOf(ctx('slack.message', { channel: 'C0DEV', ts: '1.1' }))).toBeUndefined()
    expect(requestMessageOf(ctx('slack.request', { channel: 'C0DEV' }))).toBeUndefined()
  })
})

describe('slackRequestIssueHooks', () => {
  it('links the issue to the thread of the request: the section request_slack_review reads', async () => {
    const sl = slack()
    const sections = await slackRequestIssueHooks(sl).sections?.(request())
    expect(sl.permalink).toHaveBeenCalledWith('C0DEV', '1700000000.000100')
    expect(sections).toEqual([{ id: 'slack', markdown: `## Slack\n\n${PERMALINK}` }])
  })

  it('answers in the thread with the issue, as owner/repo#N for locateSlack', async () => {
    const sl = slack()
    await slackRequestIssueHooks(sl).onCreated?.(ISSUE, request())
    expect(sl.postMessage).toHaveBeenCalledWith({
      channel: 'C0DEV',
      threadTs: '1700000000.000100',
      text: 'Issue: acme/tienda-web#42\nhttps://github.com/acme/tienda-web/issues/42',
    })
  })

  it('a failed answer says the thread is missing it', async () => {
    const sl = slack()
    sl.postMessage.mockImplementation(async () => {
      throw new Error('channel_not_found')
    })
    await expect(slackRequestIssueHooks(sl).onCreated?.(ISSUE, request())).rejects.toThrow(
      /no se pudo contestar en el hilo del pedido: channel_not_found/,
    )
  })

  it('does nothing for an issue created outside a request, or without Slack', async () => {
    for (const [sl, event] of [
      [slack(), ctx('issue.status_changed', {})],
      [slack(false), request()],
    ] as const) {
      const hooks = slackRequestIssueHooks(sl)
      expect(await hooks.sections?.(event)).toEqual([])
      await hooks.onCreated?.(ISSUE, event)
      expect(sl.permalink).not.toHaveBeenCalled()
      expect(sl.postMessage).not.toHaveBeenCalled()
    }
  })
})
