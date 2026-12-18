import { describe, expect, it, vi } from 'vitest'
import { parseSlackPermalink, threadTsOf } from '../permalink.js'
import { SlackClient } from '../SlackClient.js'

const answer = (body: Record<string, unknown>) =>
  new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } })

describe('parseSlackPermalink', () => {
  it('reads channel and ts, and the thread of a reply', () => {
    expect(parseSlackPermalink('https://x.slack.com/archives/C0ABC/p1699999999123456')).toEqual({
      channel: 'C0ABC',
      ts: '1699999999.123456',
    })
    const reply = 'https://x.slack.com/archives/C0ABC/p1699999999123456?thread_ts=1600000000.000001'
    expect(threadTsOf(reply)).toBe('1600000000.000001')
    expect(threadTsOf('https://x.slack.com/archives/C0ABC/p1699999999123456')).toBe(
      '1699999999.123456',
    )
  })

  it('rejects what is not a Slack permalink', () => {
    expect(() => parseSlackPermalink('no')).toThrow(/no es una URL/)
    expect(() => parseSlackPermalink('https://github.com/x')).toThrow(/slack.com/)
    expect(() => parseSlackPermalink('https://x.slack.com/foo')).toThrow(/permalink/)
  })
})

describe('SlackClient', () => {
  it('posts with the bot token, in a thread when asked', async () => {
    const fetchImpl = vi.fn(async (_url: string, _init?: RequestInit) =>
      answer({ ok: true, channel: 'C1', ts: '1.2' }),
    )
    const client = new SlackClient({ token: 'xoxb', fetchImpl: fetchImpl as never })

    expect(await client.postMessage({ channel: 'C1', text: 'hola', threadTs: '1.0' })).toEqual({
      channel: 'C1',
      ts: '1.2',
    })
    const [url, init] = fetchImpl.mock.calls[0] ?? []
    expect(url).toBe('https://slack.com/api/chat.postMessage')
    expect(init?.headers).toMatchObject({ Authorization: 'Bearer xoxb' })
    expect(JSON.parse(String(init?.body))).toEqual({
      channel: 'C1',
      text: 'hola',
      thread_ts: '1.0',
    })
  })

  it('publishes the Home tab of a user, replacing the whole view', async () => {
    const fetchImpl = vi.fn(async (_url: string, _init?: RequestInit) => answer({ ok: true }))
    const client = new SlackClient({ token: 'xoxb', fetchImpl: fetchImpl as never })
    const blocks = [{ type: 'section', text: { type: 'mrkdwn', text: 'hola' } }]
    await client.publishHome({ userId: 'U7', blocks })
    const [url, init] = fetchImpl.mock.calls[0] ?? []
    expect(url).toBe('https://slack.com/api/views.publish')
    expect(JSON.parse(String(init?.body))).toEqual({
      user_id: 'U7',
      view: { type: 'home', blocks },
    })
  })

  it('adds and removes reactions, tolerating the ones already there (or already gone)', async () => {
    const fetchImpl = vi.fn(async (url: string, _init?: RequestInit) =>
      url.endsWith('reactions.add')
        ? answer({ ok: false, error: 'already_reacted' })
        : answer({ ok: true }),
    )
    const client = new SlackClient({ token: 'xoxb', fetchImpl: fetchImpl as never })

    await client.addReaction({ channel: 'C1', ts: '1.2', name: 'eyes' })
    await client.removeReaction({ channel: 'C1', ts: '1.2', name: 'hourglass_flowing_sand' })
    expect(fetchImpl.mock.calls[0]?.[0]).toBe('https://slack.com/api/reactions.add')
    expect(JSON.parse(String(fetchImpl.mock.calls[0]?.[1]?.body))).toEqual({
      channel: 'C1',
      timestamp: '1.2',
      name: 'eyes',
    })
    expect(fetchImpl.mock.calls[1]?.[0]).toBe('https://slack.com/api/reactions.remove')
  })

  it('a reaction that fails for another reason throws', async () => {
    const fetchImpl = vi.fn(async () => answer({ ok: false, error: 'missing_scope' }))
    const client = new SlackClient({ token: 'xoxb', fetchImpl: fetchImpl as never })

    await expect(client.addReaction({ channel: 'C1', ts: '1.2', name: 'eyes' })).rejects.toThrow(
      'missing_scope',
    )
  })

  it('reads with GET query params and caches user names', async () => {
    const fetchImpl = vi.fn(async (url: string) =>
      url.includes('users.info')
        ? answer({ ok: true, user: { profile: { display_name: 'juli' } } })
        : answer({ ok: true, messages: [{ ts: '1', text: 'x' }] }),
    )
    const client = new SlackClient({ token: 'xoxb', fetchImpl: fetchImpl as never })

    expect(await client.replies({ channel: 'C1', ts: '1' })).toEqual([{ ts: '1', text: 'x' }])
    expect(fetchImpl.mock.calls[0]?.[0]).toBe(
      'https://slack.com/api/conversations.replies?channel=C1&ts=1&limit=200',
    )
    expect(await client.userName('U1')).toBe('juli')
    expect(await client.userName('U1')).toBe('juli')
    expect(fetchImpl).toHaveBeenCalledTimes(2)
  })

  it('says whether a channel is private, from conversations.info', async () => {
    const info: Record<string, unknown> = {
      C1: { is_private: false },
      C2: { is_private: true },
      D1: { is_im: true },
      G1: { is_mpim: true },
    }
    const fetchImpl = vi.fn(async (url: string) =>
      answer({ ok: true, channel: info[new URL(url).searchParams.get('channel') ?? ''] }),
    )
    const client = new SlackClient({ token: 'xoxb', fetchImpl: fetchImpl as never })
    expect(await client.channelIsPrivate('C1')).toBe(false)
    expect(await client.channelIsPrivate('C2')).toBe(true)
    expect(await client.channelIsPrivate('D1')).toBe(true)
    expect(await client.channelIsPrivate('G1')).toBe(true)
    expect(fetchImpl.mock.calls[0]?.[0]).toBe('https://slack.com/api/conversations.info?channel=C1')
  })

  it('throws with the Slack error, and without a token says so', async () => {
    const failing = new SlackClient({
      token: 'xoxb',
      fetchImpl: (async () => answer({ ok: false, error: 'channel_not_found' })) as never,
    })
    await expect(failing.history('C1')).rejects.toThrow('channel_not_found')
    const off = new SlackClient({ token: () => undefined })
    expect(off.enabled).toBe(false)
    await expect(off.history('C1')).rejects.toThrow(/SLACK_BOT_TOKEN/)
  })
})

describe('SlackClient.botUserId', () => {
  it('asks auth.test once and remembers the bot id', async () => {
    const fetchImpl = vi.fn(async (_url: string, _init?: RequestInit) =>
      answer({ ok: true, user_id: 'UBOT' }),
    )
    const slack = new SlackClient({ token: 'xoxb', fetchImpl: fetchImpl as never })
    expect(await slack.botUserId()).toBe('UBOT')
    expect(await slack.botUserId()).toBe('UBOT')
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    expect(String(fetchImpl.mock.calls[0]?.[0])).toContain('auth.test')
  })
})
