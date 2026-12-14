import { describe, expect, it } from 'bun:test'
import { createHmac } from 'node:crypto'
import {
  FORWARD_WINDOW_SECONDS,
  requestScope,
  runnerTokenPath,
  signedBytes,
  stampedSignature,
  stampInWindow,
  verifyStamped,
} from './runnerSignature.js'

const NOW_MS = 1_800_000_000_000
const NOW = NOW_MS / 1000

describe('runnerSignature', () => {
  it('signs `${ts}.${body}`, or `${ts}.${scope}.${body}` with a scope', () => {
    expect(signedBytes(10, '{}').toString()).toBe('10.{}')
    const scope = requestScope('post', runnerTokenPath(42))
    expect(scope).toBe('POST /api/app/installations/42/runner/token')
    expect(signedBytes(10, Buffer.from('{}'), scope).toString()).toBe(
      '10.POST /api/app/installations/42/runner/token.{}',
    )
    expect(stampedSignature('s', 10, '{}', scope)).toBe(
      `sha256=${createHmac('sha256', 's').update(`10.${scope}.{}`).digest('hex')}`,
    )
  })

  it('with a nonce, signs `${ts}.${nonce}.${scope}.${body}`; a forward stays `${ts}.${body}`', () => {
    const scope = requestScope('POST', runnerTokenPath(42))
    expect(signedBytes(10, '{}', scope, 'abc').toString()).toBe(
      '10.abc.POST /api/app/installations/42/runner/token.{}',
    )
    const body = Buffer.from('{}')
    const request = {
      timestamp: String(NOW),
      signature: stampedSignature('s', NOW, body, scope, 'n1'),
      body,
      scope,
      nonce: 'n1',
    }
    expect(verifyStamped('s', request, NOW_MS)).toBe('ok')
    expect(verifyStamped('s', { ...request, nonce: 'n2' }, NOW_MS)).toBe('invalid')
    expect(verifyStamped('s', { ...request, nonce: undefined }, NOW_MS)).toBe('invalid')
  })

  it('the window is ±5 min, inclusive', () => {
    expect(FORWARD_WINDOW_SECONDS).toBe(300)
    expect(stampInWindow(String(NOW - 300), NOW_MS)).toBe(NOW - 300)
    expect(stampInWindow(String(NOW + 300), NOW_MS)).toBe(NOW + 300)
    for (const raw of [String(NOW - 301), String(NOW + 301), undefined, '', 'abc', '1.5']) {
      expect(stampInWindow(raw, NOW_MS)).toBeUndefined()
    }
  })

  it('verifies the scope, the body, the secret and the window', () => {
    const scope = requestScope('POST', runnerTokenPath(42))
    const body = Buffer.from('{}')
    const good = stampedSignature('s', NOW, body, scope)
    const request = { timestamp: String(NOW), signature: good, body, scope }
    expect(verifyStamped('s', request, NOW_MS)).toBe('ok')
    expect(verifyStamped('other', request, NOW_MS)).toBe('invalid')
    expect(
      verifyStamped('s', { ...request, scope: requestScope('POST', runnerTokenPath(77)) }, NOW_MS),
    ).toBe('invalid')
    expect(verifyStamped('s', { ...request, body: Buffer.from('{"a":1}') }, NOW_MS)).toBe('invalid')
    expect(verifyStamped('s', { ...request, signature: undefined }, NOW_MS)).toBe('invalid')
    expect(verifyStamped('s', request, NOW_MS + 301_000)).toBe('stale')
  })
})
