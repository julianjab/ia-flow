import { describe, expect, it } from 'bun:test'
import { SlackResponseUrls } from './slackResponseUrls.js'

describe('SlackResponseUrls', () => {
  const click = { channel: 'C1', actionTs: '1.1', user: 'U1' }

  it('gives the url of a click once, and not after 30 minutes', () => {
    let now = 0
    const urls = new SlackResponseUrls(() => now)
    urls.remember(click, 'https://hooks.slack.com/a')
    expect(urls.take({ ...click, user: 'U2' })).toBeUndefined()
    expect(urls.take(click)).toBe('https://hooks.slack.com/a')
    expect(urls.take(click)).toBeUndefined()
    urls.remember(click, 'https://hooks.slack.com/b')
    now = 31 * 60_000
    expect(urls.take(click)).toBeUndefined()
  })
})
