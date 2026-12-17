import { createEvent, EventBus, type PipelineExecutionContext } from '@ia-flow/agent-engine'
import { SlackClient } from '@ia-flow/slack-api'
import { describe, expect, it, vi } from 'vitest'
import { SlackChannelHistoryAction } from '../SlackChannelHistoryAction.js'
import { SlackPostMessageAction } from '../SlackPostMessageAction.js'
import { SlackPublishHomeAction } from '../SlackPublishHomeAction.js'
import { SlackReadThreadAction } from '../SlackReadThreadAction.js'
import { SlackSetStatusAction, SlackWorkingMarks } from '../SlackSetStatusAction.js'

const ctx = (): PipelineExecutionContext => ({
  event: createEvent('e', {}),
  steps: {},
  bus: new EventBus(),
  pipelineId: 'p',
})

function fakeSlack(responses: Record<string, Record<string, unknown>>) {
  const calls: string[] = []
  const fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
    calls.push(init?.body ? `${url} ${init.body}` : url)
    const method = Object.keys(responses).find((name) => url.includes(name)) ?? ''
    return new Response(JSON.stringify({ ok: true, ...responses[method] }))
  })
  return { client: new SlackClient({ token: 't', fetchImpl: fetchImpl as never }), calls }
}

const USERS = { 'users.info': { user: { profile: { display_name: 'juli' } } } }

describe('slack actions', () => {
  it('slack_read_thread reads the whole thread of any message link, with names', async () => {
    const { client, calls } = fakeSlack({
      ...USERS,
      'conversations.replies': {
        messages: [
          { ts: '1.0', user: 'U1', text: 'raíz' },
          { ts: '1.1', bot_id: 'B1', text: 'respuesta' },
        ],
      },
    })
    const text = await new SlackReadThreadAction(client).asTool(ctx()).handler({
      permalink: 'https://x.slack.com/archives/C1/p1699999999123456?thread_ts=1600000000.000001',
    })
    expect(text).toBe('[1.0] juli: raíz\n[1.1] bot:B1: respuesta')
    expect(calls[0]).toContain('ts=1600000000.000001')
  })

  it('slack_channel_history shows the channel oldest first', async () => {
    const { client } = fakeSlack({
      ...USERS,
      'conversations.history': {
        messages: [
          { ts: '2', user: 'U1', text: 'nuevo' },
          { ts: '1', user: 'U1', text: 'viejo' },
        ],
      },
    })
    expect(
      await new SlackChannelHistoryAction(client).asTool(ctx()).handler({ channel: 'C1' }),
    ).toBe('[1] juli: viejo\n[2] juli: nuevo')
  })

  it('slack_post_message writes (needs allowWrite), in a thread, and returns the link', async () => {
    const { client, calls } = fakeSlack({
      'chat.postMessage': { channel: 'C1', ts: '3.0' },
      'chat.getPermalink': { permalink: 'https://x.slack.com/archives/C1/p3' },
    })
    const action = new SlackPostMessageAction(client)
    expect(action.sideEffects).toBe('write')
    const link = await action.asTool(ctx()).handler({
      channel: 'C1',
      text: 'hola',
      thread: 'https://x.slack.com/archives/C1/p1699999999123456',
    })
    expect(link).toBe('https://x.slack.com/archives/C1/p3')
    expect(calls[0]).toContain('"thread_ts":"1699999999.123456"')
  })

  it('slack_publish_home writes the whole Home view of a user', async () => {
    const { client, calls } = fakeSlack({ 'views.publish': {} })
    const action = new SlackPublishHomeAction(client)
    expect(action.sideEffects).toBe('write')
    const blocks = [{ type: 'header', text: { type: 'plain_text', text: 'Tu bandeja' } }]
    expect(await action.asTool(ctx()).handler({ user: 'U7', blocks })).toContain('U7')
    expect(calls[0]).toContain('views.publish')
    expect(calls[0]).toContain('"user_id":"U7"')
    expect(calls[0]).toContain('"type":"home"')
  })

  it('slack_publish_home refuses an empty view (Slack would show a blank tab)', async () => {
    const { client, calls } = fakeSlack({ 'views.publish': {} })
    await expect(
      new SlackPublishHomeAction(client).asTool(ctx()).handler({ user: 'U7', blocks: [] }),
    ).rejects.toThrow()
    expect(calls).toEqual([])
  })

  describe('slack_post_message with origin: only the thread or DM the request came from', () => {
    const posting = () =>
      fakeSlack({
        'chat.postMessage': { channel: 'C1', ts: '3.0' },
        'chat.getPermalink': { permalink: 'https://x.slack.com/archives/C1/p3' },
      })
    const THREAD = 'https://x.slack.com/archives/C1/p1699999999123456'

    it('posts in the thread of the origin', async () => {
      const { client, calls } = posting()
      const action = new SlackPostMessageAction(client, {
        origin: () => ({ channel: 'C1', threadTs: '1699999999.123456' }),
      })
      await action.asTool(ctx()).handler({ channel: 'C1', text: 'hola', thread: THREAD })
      expect(calls[0]).toContain('"thread_ts":"1699999999.123456"')
    })

    it('rejects another channel, another thread, or a loose message outside a DM', async () => {
      const { client, calls } = posting()
      const action = new SlackPostMessageAction(client, {
        origin: () => ({ channel: 'C1', threadTs: '1600000000.000001' }),
      }).asTool(ctx())
      await expect(action.handler({ channel: 'C2', text: 'x', thread: THREAD })).rejects.toThrow(
        /no en C2/,
      )
      await expect(action.handler({ channel: 'C1', text: 'x', thread: THREAD })).rejects.toThrow(
        /1600000000\.000001/,
      )
      await expect(action.handler({ channel: 'C1', text: 'x' })).rejects.toThrow(/thread/)
      expect(calls).toEqual([])
    })

    it('in a DM, also a loose message in the same DM', async () => {
      const { client, calls } = posting()
      const action = new SlackPostMessageAction(client, {
        origin: () => ({ channel: 'D1', threadTs: '1.0', isDm: true }),
      })
      await action.asTool(ctx()).handler({ channel: 'D1', text: 'hola' })
      expect(calls[0]).toContain('"channel":"D1"')
      expect(calls[0]).not.toContain('thread_ts')
    })

    it('without an origin (the request did not come from Slack) posts nothing', async () => {
      const { client, calls } = posting()
      const action = new SlackPostMessageAction(client, { origin: () => undefined })
      await expect(
        action.asTool(ctx()).handler({ channel: 'C1', text: 'x', thread: THREAD }),
      ).rejects.toThrow(/no vino de Slack/)
      expect(calls).toEqual([])
    })
  })

  describe('slack_set_status: «está pensando…» en el hilo', () => {
    const run = (action: SlackSetStatusAction, input: Record<string, unknown>) =>
      action.asTool(ctx()).handler(input)

    it('pone el estado nativo del hilo, con sus mensajes que rotan', async () => {
      const { client, calls } = fakeSlack({})
      await run(new SlackSetStatusAction(client, new SlackWorkingMarks()), {
        channel: 'C1',
        thread_ts: '1.0',
        message_ts: '1.5',
        status: 'está pensando…',
        loading_messages: ['leyendo el hilo'],
      })
      expect(calls).toHaveLength(1)
      expect(calls[0]).toContain('assistant.threads.setStatus')
      expect(JSON.parse(calls[0]?.split(' ').slice(1).join(' ') ?? '{}')).toEqual({
        channel_id: 'C1',
        thread_ts: '1.0',
        status: 'está pensando…',
        loading_messages: ['leyendo el hilo'],
      })
    })

    it('un DM o una mención suelta no traen thread_ts: el hilo es el mensaje', async () => {
      const { client, calls } = fakeSlack({})
      await run(new SlackSetStatusAction(client, new SlackWorkingMarks()), {
        channel: 'D1',
        thread_ts: '',
        message_ts: '2.0',
        status: 'está pensando…',
      })
      expect(calls[0]).toContain('"thread_ts":"2.0"')
    })

    it('si Slack rechaza el estado, pone 👀 en el mensaje y slack_post_message la saca al contestar', async () => {
      const { client, calls } = fakeSlack({
        'assistant.threads.setStatus': { ok: false, error: 'not_allowed' },
        'chat.postMessage': { channel: 'C1', ts: '1.9' },
        'chat.getPermalink': { permalink: 'https://x.slack.com/archives/C1/p19' },
      })
      const marks = new SlackWorkingMarks()
      const note = await run(new SlackSetStatusAction(client, marks), {
        channel: 'C1',
        thread_ts: '1.0',
        message_ts: '1.5',
        status: 'está pensando…',
      })
      expect(note).toContain('not_allowed')
      expect(calls[1]).toContain('reactions.add')
      expect(calls[1]).toContain('"timestamp":"1.5"')
      await new SlackPostMessageAction(client, { marks }).asTool(ctx()).handler({
        channel: 'C1',
        text: 'listo',
        thread: 'https://x.slack.com/archives/C1/p1500000000000000?thread_ts=1.0',
      })
      const removed = calls.filter((call) => call.includes('reactions.remove'))
      expect(removed).toHaveLength(1)
      expect(removed[0]).toContain('"timestamp":"1.5"')
    })

    it('status vacío limpia: la 👀 si había, si no el estado nativo', async () => {
      const { client, calls } = fakeSlack({
        'assistant.threads.setStatus': { ok: false, error: 'not_allowed' },
      })
      const marks = new SlackWorkingMarks()
      const action = new SlackSetStatusAction(client, marks)
      const where = { channel: 'C1', thread_ts: '1.0', message_ts: '1.5' }
      await run(action, { ...where, status: 'está pensando…' })
      await run(action, { ...where, status: '' })
      expect(calls.at(-1)).toContain('reactions.remove')

      // Sin 👀: saca el estado, y si Slack ya lo había sacado (se contestó) no falla.
      const native = fakeSlack({})
      await run(new SlackSetStatusAction(native.client, new SlackWorkingMarks()), {
        ...where,
        status: '',
      })
      expect(native.calls[0]).toContain('"status":""')
    })
  })
})
