import { describe, expect, it } from 'bun:test'
import { TokenRateLimit } from './TokenRateLimit.js'

describe('TokenRateLimit', () => {
  it('lets up to the limit through in the window, then says how long to wait', () => {
    const rate = new TokenRateLimit(2, 60_000)
    expect(rate.take(42, 0)).toEqual({ ok: true })
    expect(rate.take(42, 10_000)).toEqual({ ok: true })
    // El más viejo (en 0) sale de la ventana a los 60 s: faltan 40 s.
    expect(rate.take(42, 20_000)).toEqual({ ok: false, retryAfterSeconds: 40 })
  })

  it('the window slides: once the oldest leaves it, there is room again', () => {
    const rate = new TokenRateLimit(2, 60_000)
    rate.take(42, 0)
    rate.take(42, 10_000)
    expect(rate.take(42, 60_001)).toEqual({ ok: true })
    expect(rate.take(42, 60_002)).toEqual({ ok: false, retryAfterSeconds: 10 })
  })

  it('a refused request is not counted, and installations do not share the quota', () => {
    const rate = new TokenRateLimit(1, 60_000)
    expect(rate.take(42, 0)).toEqual({ ok: true })
    expect(rate.take(42, 1_000).ok).toBe(false)
    expect(rate.take(42, 2_000).ok).toBe(false)
    // Los rechazados no corren la ventana: a los 60 s del único aceptado, vuelve a haber lugar.
    expect(rate.take(42, 60_001)).toEqual({ ok: true })
    expect(rate.take(77, 1_000)).toEqual({ ok: true })
  })
})
