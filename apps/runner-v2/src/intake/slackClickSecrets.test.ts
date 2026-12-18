import { describe, expect, it } from 'bun:test'
import { SlackClickSecrets } from './slackClickSecrets.js'

describe('SlackClickSecrets', () => {
  const click = { channel: 'C1', actionTs: '1.1', user: 'U1' }

  it('gives each secret of a click once, to that same click, and nothing after 30 minutes', () => {
    let now = 0
    const secrets = new SlackClickSecrets(() => now)
    secrets.remember(click, { responseUrl: 'https://hooks.slack.com/a', value: 'v' })
    expect(secrets.take({ ...click, user: 'U2' })).toBeUndefined()
    expect(secrets.takeValue(click)).toBe('v')
    expect(secrets.takeValue(click)).toBeUndefined()
    expect(secrets.take(click)).toBe('https://hooks.slack.com/a')
    expect(secrets.take(click)).toBeUndefined()
    secrets.remember(click, { value: 'w' })
    now = 31 * 60_000
    expect(secrets.takeValue(click)).toBeUndefined()
  })

  it('remembers nothing for a click without secrets', () => {
    const secrets = new SlackClickSecrets()
    secrets.remember(click, {})
    expect(secrets.take(click)).toBeUndefined()
  })
})
