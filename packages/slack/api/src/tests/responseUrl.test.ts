import { describe, expect, it, vi } from 'vitest'
import { isSlackResponseUrl, respondToSlackAction } from '../responseUrl.js'
import { SlackClient } from '../SlackClient.js'

const URL_OK = 'https://hooks.slack.com/actions/T1/123/secret'

describe('isSlackResponseUrl', () => {
  it('accepts only https on hooks.slack.com, without port or credentials', () => {
    expect(isSlackResponseUrl(URL_OK)).toBe(true)
    expect(isSlackResponseUrl('http://hooks.slack.com/actions/x')).toBe(false)
    expect(isSlackResponseUrl('https://hooks.slack.com.evil.test/x')).toBe(false)
    expect(isSlackResponseUrl('https://evil.test/hooks.slack.com')).toBe(false)
    expect(isSlackResponseUrl('https://hooks.slack.com:8443/x')).toBe(false)
    expect(isSlackResponseUrl('https://u:p@hooks.slack.com/x')).toBe(false)
    expect(isSlackResponseUrl('no')).toBe(false)
  })
})

describe('respondToSlackAction', () => {
  it('posts an ephemeral by default, and can replace the original', async () => {
    const fetchImpl = vi.fn(async (_url: string, _init?: RequestInit) => new Response('ok'))
    await respondToSlackAction(URL_OK, { text: 'venció' }, { fetchImpl: fetchImpl as never })
    await respondToSlackAction(
      URL_OK,
      { text: 'Confirmado', replaceOriginal: true, responseType: 'in_channel' },
      { fetchImpl: fetchImpl as never },
    )
    expect(JSON.parse(String(fetchImpl.mock.calls[0]?.[1]?.body))).toEqual({
      text: 'venció',
      response_type: 'ephemeral',
    })
    expect(JSON.parse(String(fetchImpl.mock.calls[1]?.[1]?.body))).toEqual({
      text: 'Confirmado',
      response_type: 'in_channel',
      replace_original: true,
    })
  })

  it('refuses another host and never puts the URL in an error', async () => {
    const fetchImpl = vi.fn()
    await expect(
      respondToSlackAction(
        'https://evil.test/secret',
        { text: 'x' },
        { fetchImpl: fetchImpl as never },
      ),
    ).rejects.toThrow(/no es una URL de hooks.slack.com/)
    expect(fetchImpl).not.toHaveBeenCalled()
    const failing = vi.fn(async () => new Response('no', { status: 404 }))
    const error = await respondToSlackAction(
      URL_OK,
      { text: 'x' },
      { fetchImpl: failing as never },
    ).catch((e: Error) => e)
    expect(String(error)).toMatch(/HTTP 404/)
    expect(String(error)).not.toContain('secret')
    const down = vi.fn(async () => {
      throw new Error(`connect ${URL_OK}`)
    })
    const net = await respondToSlackAction(
      URL_OK,
      { text: 'x' },
      { fetchImpl: down as never },
    ).catch((e: Error) => e)
    expect(String(net)).not.toContain('secret')
  })
})

describe('SlackClient: blocks, update and ephemeral', () => {
  const setup = () => {
    const fetchImpl = vi.fn(
      async (_url: string, _init?: RequestInit) =>
        new Response(JSON.stringify({ ok: true, channel: 'C1', ts: '1.2' })),
    )
    return { fetchImpl, client: new SlackClient({ token: 'xoxb', fetchImpl: fetchImpl as never }) }
  }
  const body = (fetchImpl: ReturnType<typeof setup>['fetchImpl'], i = 0) =>
    JSON.parse(String(fetchImpl.mock.calls[i]?.[1]?.body))

  it('posts blocks with the text as fallback', async () => {
    const { client, fetchImpl } = setup()
    const blocks = [{ type: 'actions', elements: [] }]
    await client.postMessage({ channel: 'C1', text: 'resumen', blocks })
    expect(body(fetchImpl)).toEqual({ channel: 'C1', text: 'resumen', blocks })
  })

  it('updates a message, dropping its blocks unless new ones are given', async () => {
    const { client, fetchImpl } = setup()
    await client.updateMessage({ channel: 'C1', ts: '1.2', text: 'Confirmado por @alice' })
    expect(fetchImpl.mock.calls[0]?.[0]).toBe('https://slack.com/api/chat.update')
    expect(body(fetchImpl)).toEqual({
      channel: 'C1',
      ts: '1.2',
      text: 'Confirmado por @alice',
      blocks: [],
    })
  })

  it('posts an ephemeral to one user, in a thread', async () => {
    const { client, fetchImpl } = setup()
    await client.postEphemeral({ channel: 'C1', user: 'U1', text: 'venció', threadTs: '1.0' })
    expect(fetchImpl.mock.calls[0]?.[0]).toBe('https://slack.com/api/chat.postEphemeral')
    expect(body(fetchImpl)).toEqual({ channel: 'C1', user: 'U1', text: 'venció', thread_ts: '1.0' })
  })
})

describe('SlackClient.teamId', () => {
  it('reads the workspace from the same auth.test as the bot id, once', async () => {
    const fetchImpl = vi.fn(
      async () => new Response(JSON.stringify({ ok: true, user_id: 'UBOT', team_id: 'T1' })),
    )
    const client = new SlackClient({ token: 'xoxb', fetchImpl: fetchImpl as never })
    expect(await client.teamId()).toBe('T1')
    expect(await client.botUserId()).toBe('UBOT')
    expect(await client.teamId()).toBe('T1')
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })
})
