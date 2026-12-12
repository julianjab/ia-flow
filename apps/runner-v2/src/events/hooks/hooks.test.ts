import { describe, expect, it } from 'bun:test'
import { hookEvent } from './hookEvent.js'
import { signHook, verifyHook } from './signature.js'
import { TokenBucket } from './TokenBucket.js'

const SECRET = 'whsec_acme'
const body = Buffer.from('{"lead_id":7}')

describe('signHook / verifyHook', () => {
  it('accepts its own signature inside the window', () => {
    const signature = signHook(SECRET, '1000', body)
    expect(signature).toMatch(/^sha256=[0-9a-f]{64}$/)
    expect(verifyHook(SECRET, '1000', signature, body, 1000 + 299)).toBe(true)
  })

  it('rejects another secret, a touched body or timestamp, and an old or future timestamp', () => {
    const signature = signHook(SECRET, '1000', body)
    expect(verifyHook('whsec_otro', '1000', signature, body, 1000)).toBe(false)
    expect(verifyHook(SECRET, '1000', signature, Buffer.from('{"lead_id":8}'), 1000)).toBe(false)
    expect(verifyHook(SECRET, '1001', signature, body, 1000)).toBe(false)
    expect(verifyHook(SECRET, '1000', signature, body, 1000 + 301)).toBe(false)
    expect(verifyHook(SECRET, '1000', signature, body, 1000 - 301)).toBe(false)
  })

  it('rejects what is missing or malformed', () => {
    const signature = signHook(SECRET, '1000', body)
    expect(verifyHook(SECRET, undefined, signature, body, 1000)).toBe(false)
    expect(verifyHook(SECRET, '1000', undefined, body, 1000)).toBe(false)
    expect(verifyHook(SECRET, 'ayer', signature, body, 1000)).toBe(false)
    expect(verifyHook(SECRET, '1000', 'sha256=corta', body, 1000)).toBe(false)
  })
})

describe('TokenBucket', () => {
  it('spends its capacity, then refills by elapsed time, per key', () => {
    let now = 0
    const bucket = new TokenBucket({ capacity: 2, perSecond: 1, now: () => now })
    expect(bucket.take('acme').allowed).toBe(true)
    expect(bucket.take('acme').allowed).toBe(true)
    expect(bucket.take('acme')).toEqual({ allowed: false, retryAfterS: 1 })
    expect(bucket.take('otra').allowed).toBe(true)
    now = 1000
    expect(bucket.take('acme').allowed).toBe(true)
    expect(bucket.take('acme').allowed).toBe(false)
    now = 60_000
    expect(bucket.take('acme').allowed).toBe(true)
    expect(bucket.take('acme').allowed).toBe(true)
    expect(bucket.take('acme').allowed).toBe(false)
  })
})

describe('hookEvent', () => {
  const source = { name: 'acme', actor_field: 'by.email', id_field: 'lead_id' }

  it('types it <source>.<event>, adds the actor and dedupes by the id', () => {
    const event = hookEvent({
      source,
      event: 'lead_created',
      signature: 'sha256=x',
      payload: { lead_id: 7, by: { email: 'ana@acme.test' } },
    })
    if ('problem' in event) throw new Error(event.problem)
    expect(event.type).toBe('acme.lead_created')
    expect(event.payload).toMatchObject({ lead_id: 7, actor: 'ana@acme.test' })
    expect(event.dedupeKey).toBe('hook:acme:7')
    expect(event.scope).toEqual({ source: 'hook', hook: 'acme', deliveryId: '7' })
  })

  it('takes the event name from the payload, the id from the header, or dedupes by signature', () => {
    const fromBody = hookEvent({
      source: { name: 'acme' },
      signature: 'sha256=abc',
      payload: { event: 'lead_created' },
    })
    if ('problem' in fromBody) throw new Error(fromBody.problem)
    expect(fromBody.type).toBe('acme.lead_created')
    expect(fromBody.dedupeKey).toBe('hook:acme:sha256=abc')
    const fromHeader = hookEvent({
      source,
      event: 'x',
      delivery: 'd-9',
      signature: 's',
      payload: { lead_id: 7 },
    })
    expect('problem' in fromHeader ? '' : fromHeader.dedupeKey).toBe('hook:acme:d-9')
  })

  it('says what is wrong without an event name, or with an invalid one', () => {
    expect(hookEvent({ source: { name: 'acme' }, signature: 's', payload: {} })).toEqual({
      problem: 'falta el nombre del evento (X-Ia-Flow-Event)',
    })
    expect(
      hookEvent({ source: { name: 'acme' }, event: 'a b', signature: 's', payload: {} }),
    ).toEqual({ problem: 'nombre de evento inválido' })
  })
})
