import { describe, expect, it } from 'bun:test'
import { ChannelPrivacy, privacyOf } from './slackPrivacy.js'

describe('privacyOf', () => {
  it('trusts the channel_type of the event', () => {
    expect(privacyOf('C1', 'im')).toBe(true)
    expect(privacyOf('C1', 'mpim')).toBe(true)
    expect(privacyOf('C1', 'group')).toBe(true)
    expect(privacyOf('C1', 'channel')).toBe(false)
  })

  it('without it, a D… or G… id is private and a C… says nothing', () => {
    expect(privacyOf('D1')).toBe(true)
    expect(privacyOf('G1')).toBe(true)
    expect(privacyOf('C1')).toBeUndefined()
  })
})

describe('ChannelPrivacy', () => {
  it('asks Slack only when the event does not tell, and once per channel', async () => {
    const asked: string[] = []
    const privacy = new ChannelPrivacy(async (channel) => {
      asked.push(channel)
      return false
    })
    expect(await privacy.of('C1')).toBe(false)
    expect(await privacy.of('C1')).toBe(false)
    expect(await privacy.of('D1')).toBe(true)
    expect(await privacy.of('C2', 'channel')).toBe(false)
    expect(asked).toEqual(['C1'])
  })

  it('learns from an event that brought the type: a later mention needs no call', async () => {
    const asked: string[] = []
    const privacy = new ChannelPrivacy(async (channel) => {
      asked.push(channel)
      return false
    })
    expect(await privacy.of('C9', 'group')).toBe(true)
    expect(await privacy.of('C9')).toBe(true)
    expect(asked).toEqual([])
  })

  it('fails closed: unknown, without a lookup or when Slack fails, is private', async () => {
    expect(await new ChannelPrivacy().of('C1')).toBe(true)
    let calls = 0
    const failing = new ChannelPrivacy(async () => {
      calls++
      throw new Error('missing_scope')
    })
    expect(await failing.of('C1')).toBe(true)
    // El error no se cachea: se vuelve a preguntar.
    expect(await failing.of('C1')).toBe(true)
    expect(calls).toBe(2)
  })

  it('what it learned expires', async () => {
    let now = 0
    let answer = false
    const privacy = new ChannelPrivacy(
      async () => answer,
      () => now,
    )
    expect(await privacy.of('C1')).toBe(false)
    answer = true
    now = 2 * 60 * 60_000
    expect(await privacy.of('C1')).toBe(true)
  })
})
