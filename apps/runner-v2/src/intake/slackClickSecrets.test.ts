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

  it('a burst of one person does not push out the clicks of the others', () => {
    const secrets = new SlackClickSecrets()
    secrets.remember(click, { value: 'alice' })
    for (let i = 0; i < 600; i++) {
      secrets.remember({ channel: 'C1', actionTs: `${i}`, user: 'UEVE' }, { value: `${i}` })
    }
    expect(secrets.takeValue(click)).toBe('alice')
    expect(secrets.takeValue({ channel: 'C1', actionTs: '599', user: 'UEVE' })).toBe('599')
    expect(secrets.takeValue({ channel: 'C1', actionTs: '0', user: 'UEVE' })).toBeUndefined()
  })
})
