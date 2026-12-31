import { describe, expect, it } from 'bun:test'
import type { DomainEvent } from '@ia-flow/agent-engine'
import type { SlackSocketEvent } from '@ia-flow/slack-socket'
import { listenedTypes } from './listening.js'
import { SlackClickSecrets } from './slackClickSecrets.js'
import {
  SLACK_ACTION_FIELDS,
  SLACK_HOME_OPENED_FIELDS,
  SLACK_MESSAGE_FIELDS,
  slackActionEvent,
  slackHomeOpenedEvent,
  slackMessageEvent,
  slackScope,
  startSlackIngress,
} from './slackIngress.js'

/** Reintenta `check` hasta que no tire (o vence): lo que `vi.waitFor` hace en vitest. */
async function waitFor(check: () => unknown, timeoutMs = 1_000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    try {
      check()
      return
    } catch (error) {
      if (Date.now() > deadline) throw error
      await new Promise((resolve) => setTimeout(resolve, 10))
    }
  }
}

const human = (extra: Partial<SlackSocketEvent> = {}): SlackSocketEvent => ({
  kind: 'app_mention',
  eventId: 'Ev1',
  channel: 'C1',
  user: 'U1',
  text: '<@UBOT> crea un issue',
  ts: '10.1',
  isThreadReply: false,
  mentions: ['UBOT'],
  fromBot: false,
  isDm: false,
  ...extra,
})

describe('slackMessageEvent', () => {
  it('carries the catalog fields and whether the bot was mentioned', () => {
    const event = slackMessageEvent(human(), 'UBOT')
    expect(event.type).toBe('slack.message')
    expect(event.payload).toMatchObject({
      text: '<@UBOT> crea un issue',
      channel: 'C1',
      author: 'U1',
      ts: '10.1',
      isThreadReply: false,
      mentionsBot: true,
    })
    expect(event.payload.threadTs).toBeUndefined()
    expect(event.scope).toEqual({ source: 'slack', channel: 'C1' })
  })

  it('scopes a thread reply by its thread, and does not claim a mention it cannot check', () => {
    const reply = human({ kind: 'message', threadTs: '9.0', isThreadReply: true })
    expect(slackScope(reply)).toEqual({ source: 'slack', channel: 'C1', thread: 'C1:9.0' })
    expect(slackMessageEvent(reply, undefined).payload).toMatchObject({
      threadTs: '9.0',
      isThreadReply: true,
      mentionsBot: false,
    })
  })

  it('carries authorIsBot, so a pipeline can tell a reviewer agent from a person', () => {
    const reply = human({ kind: 'message', threadTs: '9.0', isThreadReply: true, fromBot: true })
    expect(slackMessageEvent(reply, 'UBOT').payload).toMatchObject({ authorIsBot: true })
    expect(slackMessageEvent(human(), 'UBOT').payload).toMatchObject({ authorIsBot: false })
  })

  it('carries the root of the thread when it has one, and nothing otherwise', () => {
    const root = { text: 'acme/api#7', fromBot: true, fromSelf: true, mentionsSelf: false }
    const reply = human({ kind: 'message', threadTs: '9.0', isThreadReply: true })
    expect(slackMessageEvent(reply, 'UBOT', root).payload).toMatchObject({ root })
    expect(slackMessageEvent(human(), 'UBOT').payload).not.toHaveProperty('root')
  })

  it('carries isDm, so a pipeline can tell a direct message from a channel', () => {
    const dm = human({ kind: 'message', channel: 'D1', isDm: true })
    expect(slackMessageEvent(dm, 'UBOT').payload).toMatchObject({ isDm: true, channel: 'D1' })
  })
  it('carries the thread key: the root ts in a thread, its own ts when it is the root', () => {
    expect(slackMessageEvent(human(), 'UBOT').payload).toMatchObject({ threadKey: 'C1:10.1' })
    const reply = human({ ts: '11.0', threadTs: '10.1', isThreadReply: true })
    expect(slackMessageEvent(reply, 'UBOT').payload).toMatchObject({ threadKey: 'C1:10.1' })
  })

  it('says whether the channel is private: its type, its id, or private if unknown', () => {
    const pub = human({ kind: 'message', channelType: 'channel' })
    expect(slackMessageEvent(pub, 'UBOT').payload).toMatchObject({
      channelType: 'channel',
      isPrivate: false,
    })
    expect(slackMessageEvent(human({ channelType: 'group' }), 'UBOT').payload).toMatchObject({
      isPrivate: true,
    })
    expect(slackMessageEvent(human({ channel: 'D1' }), 'UBOT').payload).toMatchObject({
      isPrivate: true,
    })
    // Una mención (sin channel_type) en un C…: privado, salvo que el ingreso lo sepa.
    expect(slackMessageEvent(human(), 'UBOT').payload).toMatchObject({ isPrivate: true })
    expect(slackMessageEvent(human(), 'UBOT', undefined, false).payload).toMatchObject({
      isPrivate: false,
    })
  })
})

describe('listenedTypes', () => {
  it('lists the raw GitHub and Slack types some pipeline listens to', () => {
    const mounted = {
      pipelines: () =>
        [{ on: ['github.issue_comment', 'slack.message'] }, { on: ['issue.created'] }] as never,
    }
    expect([...listenedTypes(mounted)].sort()).toEqual(['github.issue_comment', 'slack.message'])
    expect([...listenedTypes(mounted, ['slack.'])]).toEqual(['slack.message'])
  })
})

class FakeSocket {
  static all: FakeSocket[] = []
  sent: unknown[] = []
  closed = false
  onopen: ((ev: unknown) => void) | null = null
  onmessage: ((ev: { data: unknown }) => void) | null = null
  onclose: ((ev: unknown) => void) | null = null
  onerror: ((ev: unknown) => void) | null = null
  constructor(readonly url: string) {
    FakeSocket.all.push(this)
  }
  send(data: string) {
    this.sent.push(JSON.parse(data))
  }
  close() {
    if (this.closed) return
    this.closed = true
    this.onclose?.({})
  }
  receive(message: unknown) {
    this.onmessage?.({ data: JSON.stringify(message) })
  }
}

const envelope = (text = 'hola', ts = '1.1', envelopeId = 'e1') => ({
  type: 'events_api',
  envelope_id: envelopeId,
  payload: {
    event_id: `Ev-${ts}`,
    event: { type: 'message', user: 'U1', channel: 'C1', ts, text },
  },
})

function ingress(
  opts: {
    listens?: boolean
    /** Los tipos que escucha la pipeline de prueba; default `slack.message`. */
    on?: string[]
    dispatch?: (event: DomainEvent<any>) => Promise<string>
    openResult?: { ok: boolean; url?: string; error?: string }
    token?: string | undefined
    botUserId?: () => Promise<string>
    replies?: (ref: { channel: string; ts: string }) => Promise<unknown[]>
    clickSecrets?: SlackClickSecrets
  } = {},
) {
  FakeSocket.all = []
  const dispatched: DomainEvent<any>[] = []
  const logs: string[] = []
  const mounted = {
    pipelines: () =>
      (opts.listens === false ? [] : [{ on: opts.on ?? ['slack.message'] }]) as never,
    engine: {
      dispatch:
        opts.dispatch ??
        (async (event: DomainEvent<any>) => {
          dispatched.push(event)
          return 'dispatched'
        }),
    },
  }
  const reads: string[] = []
  const slack = {
    enabled: true,
    botUserId: opts.botUserId ?? (async () => 'UBOT'),
    replies: (async (ref: { channel: string; ts: string }) => {
      reads.push(`${ref.channel}:${ref.ts}`)
      return opts.replies ? opts.replies(ref) : [{ user: 'UBOT', text: 'revisar acme/api#7' }]
    }) as never,
  }
  const start = () =>
    startSlackIngress(mounted as never, slack, {
      appToken: () => ('token' in opts ? opts.token : 'xapp-1'),
      log: (line) => logs.push(line),
      ...(opts.clickSecrets ? { clickSecrets: opts.clickSecrets } : {}),
      socket: {
        fetchImpl: (async () =>
          new Response(
            JSON.stringify(opts.openResult ?? { ok: true, url: 'wss://slack.test' }),
          )) as never,
        webSocketImpl: FakeSocket as never,
      },
    })
  return { start, dispatched, logs, reads }
}

/** Arranca el ingreso y contesta el `hello` de Slack. */
async function started(i: ReturnType<typeof ingress>) {
  const pending = i.start()
  await waitFor(() => expect(FakeSocket.all).toHaveLength(1))
  FakeSocket.all[0]?.receive({ type: 'hello' })
  return { handle: await pending, socket: FakeSocket.all[0] as FakeSocket }
}

describe('startSlackIngress', () => {
  it('does not start without an app token', async () => {
    expect(await ingress({ token: undefined }).start()).toBeUndefined()
    expect(FakeSocket.all).toEqual([])
  })

  it('dispatches each human message as slack.message when a pipeline listens', async () => {
    const i = ingress()
    const { socket } = await started(i)
    socket.receive(envelope('<@UBOT> crea un issue'))
    await waitFor(() => expect(i.dispatched).toHaveLength(1))
    expect(i.dispatched[0]?.type).toBe('slack.message')
    expect(i.dispatched[0]?.payload).toMatchObject({ author: 'U1', mentionsBot: true })
    expect(i.logs).toContain('→ escuchando Slack por Socket Mode')
  })

  it('a thread reply carries its root, read once per thread', async () => {
    const i = ingress()
    const { socket } = await started(i)
    const reply = (ts: string, id: string) => ({
      ...envelope('dale', ts, id),
      payload: {
        event_id: `Ev-${ts}`,
        event: { type: 'message', user: 'U1', channel: 'C1', ts, text: 'dale', thread_ts: '9.0' },
      },
    })
    socket.receive(reply('9.1', 'e1'))
    socket.receive(reply('9.2', 'e2'))
    await waitFor(() => expect(i.dispatched).toHaveLength(2))
    expect(i.dispatched[0]?.payload).toMatchObject({
      isThreadReply: true,
      authorIsBot: false,
      root: { text: 'revisar acme/api#7', fromBot: true, fromSelf: true, author: 'UBOT' },
    })
    expect(i.reads).toEqual(['C1:9.0'])
  })

  it('if the root cannot be read, the reply still goes out, without it', async () => {
    const i = ingress({
      replies: async () => {
        throw new Error('ratelimited')
      },
    })
    const { socket } = await started(i)
    socket.receive({
      ...envelope('dale', '9.1'),
      payload: {
        event_id: 'Ev-9.1',
        event: {
          type: 'message',
          user: 'U1',
          channel: 'C1',
          ts: '9.1',
          text: 'dale',
          thread_ts: '9.0',
        },
      },
    })
    await waitFor(() => expect(i.dispatched).toHaveLength(1))
    expect(i.dispatched[0]?.payload).not.toHaveProperty('root')
    expect(i.logs.some((line) => line.includes('no pude leer el raíz del hilo'))).toBe(true)
  })

  it('drops the message silently when no pipeline listens to slack.message', async () => {
    const i = ingress({ listens: false })
    const { socket } = await started(i)
    socket.receive(envelope())
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(i.dispatched).toEqual([])
    expect(socket.sent).toEqual([{ envelope_id: 'e1' }])
  })

  it('dispatches opening any tab as slack.home_opened with its tab, once per event', async () => {
    const i = ingress({ on: ['slack.home_opened'] })
    const { socket } = await started(i)
    const opened = (envelopeId: string, eventId: string, tab: string) => ({
      type: 'events_api',
      envelope_id: envelopeId,
      payload: { event_id: eventId, event: { type: 'app_home_opened', user: 'U7', tab } },
    })
    socket.receive(opened('h1', 'EvH', 'home'))
    socket.receive(opened('h2', 'EvH', 'home'))
    socket.receive(opened('m1', 'EvM', 'messages'))
    socket.receive(envelope())
    await waitFor(() => expect(i.dispatched).toHaveLength(2))
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(i.dispatched).toHaveLength(2)
    expect(i.dispatched.map((event) => [event.type, event.payload])).toEqual([
      ['slack.home_opened', { user: 'U7', tab: 'home', eventId: 'EvH' }],
      ['slack.home_opened', { user: 'U7', tab: 'messages', eventId: 'EvM' }],
    ])
  })

  it('logs a failed dispatch with its cause and keeps listening', async () => {
    let calls = 0
    const i = ingress({
      dispatch: async () => {
        calls++
        throw new AggregateError([new Error('sin acceso')], '1 pipeline(s) failed')
      },
    })
    const { socket } = await started(i)
    socket.receive(envelope('a', '1.1', 'e1'))
    socket.receive(envelope('b', '2.2', 'e2'))
    await waitFor(() => expect(calls).toBe(2))
    await waitFor(() =>
      expect(i.logs.some((l) => l.includes('el despacho falló') && l.includes('sin acceso'))).toBe(
        true,
      ),
    )
  })

  it('starts without the bot id when auth.test fails', async () => {
    const i = ingress({
      botUserId: async () => {
        throw new Error('invalid_auth')
      },
    })
    const { handle, socket } = await started(i)
    expect(handle).toBeDefined()
    socket.receive(envelope('<@UBOT> hola'))
    await waitFor(() => expect(i.dispatched).toHaveLength(1))
    expect(i.dispatched[0]?.payload.mentionsBot).toBe(false)
  })

  it('does not bring the runner down when Slack refuses the token', async () => {
    const i = ingress({ openResult: { ok: false, error: 'invalid_auth' } })
    expect(await i.start()).toBeUndefined()
    expect(i.logs.some((l) => l.includes('no arrancó') && l.includes('invalid_auth'))).toBe(true)
  })

  it('stop() closes the connection', async () => {
    const i = ingress()
    const { handle, socket } = await started(i)
    handle?.stop()
    expect(socket.closed).toBe(true)
  })
})

describe('SLACK_MESSAGE_FIELDS', () => {
  /** Las hojas de un payload (`root.fromSelf`). */
  const leaves = (value: Record<string, unknown>, prefix = ''): string[] =>
    Object.entries(value).flatMap(([key, child]) =>
      child !== null && typeof child === 'object' && !Array.isArray(child)
        ? leaves(child as Record<string, unknown>, `${prefix}${key}.`)
        : [`${prefix}${key}`],
    )

  it('declara exactamente lo que trae el slack.message, con raíz y sin ella', () => {
    const root = { text: 'x', fromBot: true, fromSelf: true, mentionsSelf: false, author: 'UB' }
    const reply = human({
      kind: 'message',
      threadTs: '9.0',
      isThreadReply: true,
      channelType: 'channel',
    })
    const declared = SLACK_MESSAGE_FIELDS.map((field) => field.path).sort()
    expect(leaves(slackMessageEvent(reply, 'UBOT', root).payload).sort()).toEqual(declared)
    for (const path of leaves(slackMessageEvent(human(), 'UBOT').payload)) {
      expect(declared).toContain(path)
    }
  })
})

describe('SLACK_HOME_OPENED_FIELDS', () => {
  it('declara exactamente lo que trae el slack.home_opened', () => {
    const event = slackHomeOpenedEvent({
      kind: 'home_opened',
      eventId: 'EvH',
      user: 'U7',
      tab: 'messages',
    })
    expect(Object.keys(event.payload).sort()).toEqual(
      SLACK_HOME_OPENED_FIELDS.map((field) => field.path).sort(),
    )
  })
})

const CLICK = {
  kind: 'block_action' as const,
  actionId: 'ia-flow.proposal.confirm',
  value: 'v',
  element: 'button' as const,
  user: 'U1',
  channel: 'C1',
  messageTs: '5.5',
  threadTs: '4.4',
  actionTs: '9.9',
  isDm: false,
  triggerId: 'tr',
  responseUrl: 'https://hooks.slack.com/actions/T/1/secret',
}

describe('slackActionEvent', () => {
  it('carries no secret the journal would keep: response_url, trigger_id, a runner button value', () => {
    const event = slackActionEvent(CLICK)
    expect(event.type).toBe('slack.action')
    const saved = JSON.stringify(event.payload)
    expect(saved).not.toContain('hooks.slack.com')
    expect(saved).not.toContain('"tr"')
    expect(event.payload).not.toHaveProperty('value')
    expect(event.payload).not.toHaveProperty('triggerId')
    expect(event.scope).toEqual({ source: 'slack', channel: 'C1', user: 'U1', thread: 'C1:4.4' })
  })

  it('carries the value of a button of a config, which is not a secret', () => {
    expect(
      slackActionEvent({ ...CLICK, actionId: 'pick_column', value: 'Build' }).payload,
    ).toMatchObject({ actionId: 'pick_column', value: 'Build' })
  })

  it('declares exactly what the slack.action carries', () => {
    expect(
      Object.keys(
        slackActionEvent({ ...CLICK, actionId: 'pick', blockId: 'b', teamId: 'T' }).payload,
      ).sort(),
    ).toEqual(SLACK_ACTION_FIELDS.map((field) => field.path).sort())
  })
})

describe('startSlackIngress: clicks', () => {
  const interactive = {
    type: 'interactive',
    envelope_id: 'i1',
    payload: {
      type: 'block_actions',
      user: { id: 'U1' },
      response_url: 'https://hooks.slack.com/actions/T/1/secret',
      container: { type: 'message', channel_id: 'C1', message_ts: '5.5' },
      actions: [
        { type: 'button', action_id: 'ia-flow.proposal.confirm', value: 'v', action_ts: '9.9' },
      ],
    },
  }

  it('dispatches a click as slack.action and keeps its response_url and value aside, once', async () => {
    const clickSecrets = new SlackClickSecrets()
    const i = ingress({ on: ['slack.action'], clickSecrets })
    const { socket } = await started(i)
    socket.receive(interactive)
    await waitFor(() => expect(i.dispatched).toHaveLength(1))
    expect(i.dispatched[0]?.payload).toMatchObject({
      actionId: 'ia-flow.proposal.confirm',
      user: 'U1',
    })
    const click = { channel: 'C1', actionTs: '9.9', user: 'U1' }
    expect(i.dispatched[0]?.payload).not.toHaveProperty('value')
    expect(clickSecrets.takeValue(click)).toBe('v')
    expect(clickSecrets.takeValue(click)).toBeUndefined()
    expect(clickSecrets.take(click)).toBe('https://hooks.slack.com/actions/T/1/secret')
    expect(clickSecrets.take(click)).toBeUndefined()
  })

  it('drops clicks silently when no pipeline listens to slack.action', async () => {
    const i = ingress()
    const { socket } = await started(i)
    socket.receive(interactive)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(i.dispatched).toEqual([])
    expect(socket.sent).toContainEqual({ envelope_id: 'i1' })
  })
})
