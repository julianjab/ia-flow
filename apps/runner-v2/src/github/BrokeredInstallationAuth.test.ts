import { describe, expect, it } from 'bun:test'
import { addLogSink } from '@ia-flow/telemetry'
import {
  RUNNER_TOKEN_NONCE_HEADER,
  RUNNER_TOKEN_SIGNATURE_HEADER,
  RUNNER_TOKEN_TIMESTAMP_HEADER,
  requestScope,
  runnerTokenPath,
  verifyStamped,
} from '../http/runnerSignature.js'
import {
  BrokeredInstallationAuth,
  BrokeredTokenError,
  sharedRunnerUrlProblem,
} from './BrokeredInstallationAuth.js'

const T0 = 1_800_000_000_000
const HOUR = 3_600_000

/** El compartido de mentira: verifica la firma como el de verdad y emite `tok-<n>`, que vence en
 *  `lifeMs` desde su reloj. */
function fakeShared(clock: { now: number }, options: { status?: number; lifeMs?: number } = {}) {
  const calls: Array<{ url: string; verdict: string; nonce: string | null }> = []
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input)
    const headers = new Headers(init?.headers)
    const verdict = verifyStamped(
      'reg-secret',
      {
        timestamp: headers.get(RUNNER_TOKEN_TIMESTAMP_HEADER) ?? undefined,
        signature: headers.get(RUNNER_TOKEN_SIGNATURE_HEADER) ?? undefined,
        body: Buffer.from(String(init?.body ?? '')),
        scope: requestScope(init?.method ?? 'GET', new URL(url).pathname),
        nonce: headers.get(RUNNER_TOKEN_NONCE_HEADER) ?? undefined,
      },
      clock.now,
    )
    calls.push({ url, verdict, nonce: headers.get(RUNNER_TOKEN_NONCE_HEADER) })
    if (options.status)
      return Response.json({ error: 'firma inválida' }, { status: options.status })
    if (verdict !== 'ok') return Response.json({ error: 'firma inválida' }, { status: 401 })
    return Response.json({
      token: `tok-${calls.length}`,
      expires_at: new Date(clock.now + (options.lifeMs ?? HOUR)).toISOString(),
    })
  }) as unknown as typeof fetch
  return { calls, fetchImpl }
}

function auth(
  clock: { now: number },
  fetchImpl: typeof fetch,
  url = 'https://shared.example.test/',
) {
  return new BrokeredInstallationAuth({
    sharedRunnerUrl: url,
    installationId: 42,
    secret: 'reg-secret',
    fetchImpl,
    now: () => clock.now,
  })
}

describe('BrokeredInstallationAuth', () => {
  it('asks the shared runner for its installation token, signed for that route, and caches it', async () => {
    const clock = { now: T0 }
    const shared = fakeShared(clock)
    const broker = auth(clock, shared.fetchImpl)
    expect(await broker.getToken()).toBe('tok-1')
    clock.now += 30 * 60_000
    expect(await broker.getToken()).toBe('tok-1')
    expect(shared.calls).toMatchObject([
      { url: `https://shared.example.test${runnerTokenPath(42)}`, verdict: 'ok' },
    ])
  })

  it('renews once less than 5 min are left, on the next request (no timers)', async () => {
    const clock = { now: T0 }
    const shared = fakeShared(clock)
    const broker = auth(clock, shared.fetchImpl)
    await broker.getToken()
    clock.now = T0 + HOUR - 5 * 60_000 + 1_000
    expect(await broker.getToken()).toBe('tok-2')
    expect(shared.calls).toHaveLength(2)
    broker.invalidate()
    expect(await broker.getToken()).toBe('tok-3')
  })

  it('every request carries a new random nonce, inside the signature', async () => {
    const clock = { now: T0 }
    const shared = fakeShared(clock)
    const broker = auth(clock, shared.fetchImpl)
    for (let i = 0; i < 3; i++) {
      broker.invalidate()
      await broker.getToken()
    }
    const nonces = shared.calls.map((call) => call.nonce)
    expect(shared.calls.every((call) => call.verdict === 'ok')).toBe(true)
    for (const nonce of nonces) expect(nonce).toMatch(/^[0-9a-f]{32}$/)
    expect(new Set(nonces).size).toBe(3)
  })

  it('two requests at once share one call', async () => {
    const clock = { now: T0 }
    const shared = fakeShared(clock)
    const broker = auth(clock, shared.fetchImpl)
    expect(await Promise.all([broker.getToken(), broker.getToken()])).toEqual(['tok-1', 'tok-1'])
    expect(shared.calls).toHaveLength(1)
  })

  it('a 401 from the shared runner is a clear error that says what to check', async () => {
    const clock = { now: T0 }
    const broker = auth(clock, fakeShared(clock, { status: 401 }).fetchImpl)
    const error = await broker.getToken().catch((err: unknown) => err)
    expect(error).toBeInstanceOf(BrokeredTokenError)
    expect((error as BrokeredTokenError).status).toBe(401)
    expect((error as Error).message).toContain('instalación 42 (HTTP 401: firma inválida)')
    expect((error as Error).message).toContain('IA_FLOW_APP_FORWARD_SECRET')
  })

  it('an unreachable shared runner or a reply without a token are errors of their own', async () => {
    const clock = { now: T0 }
    const down = auth(clock, (async () => {
      throw new Error('ECONNREFUSED')
    }) as unknown as typeof fetch)
    await expect(down.getToken()).rejects.toThrow('no respondió')
    const empty = auth(clock, (async () => Response.json({})) as unknown as typeof fetch)
    await expect(empty.getToken()).rejects.toThrow('sin { token, expires_at }')
  })

  it('never logs the token', async () => {
    const lines: string[] = []
    const stop = addLogSink((record) => lines.push(JSON.stringify(record)))
    try {
      const clock = { now: T0 }
      await auth(clock, fakeShared(clock).fetchImpl).getToken()
    } finally {
      stop()
    }
    expect(lines.join('\n')).toContain('app.token_expires_at')
    expect(lines.join('\n')).not.toContain('tok-1')
  })

  it('the shared runner URL must be https, http only on loopback with the dev flag', () => {
    expect(sharedRunnerUrlProblem('https://shared.example.test', false)).toBeUndefined()
    expect(sharedRunnerUrlProblem('http://shared.example.test', true)).toContain('sólo https')
    expect(sharedRunnerUrlProblem('http://127.0.0.1:3001', false)).toContain('sólo https')
    expect(sharedRunnerUrlProblem('http://127.0.0.1:3001', true)).toBeUndefined()
    expect(sharedRunnerUrlProblem('http://localhost:3001', true)).toBeUndefined()
    expect(sharedRunnerUrlProblem('https://u:p@shared.example.test', false)).toBe(
      'lleva credenciales',
    )
    expect(sharedRunnerUrlProblem('nope', false)).toBe('no es una URL')
    const clock = { now: T0 }
    expect(() => auth(clock, fakeShared(clock).fetchImpl, 'http://shared.example.test')).toThrow(
      'app.sharedRunnerUrl no sirve',
    )
  })
})
