import { describe, expect, it } from 'bun:test'
import { SeenNonces } from './SeenNonces.js'

const NOW = 1_800_000_000

describe('SeenNonces', () => {
  it('a nonce is claimed once per installation', () => {
    const seen = new SeenNonces(300)
    expect(seen.claim(42, 'n1', NOW, NOW)).toBe(true)
    expect(seen.claim(42, 'n1', NOW, NOW + 10)).toBe(false)
    expect(seen.claim(77, 'n1', NOW, NOW + 10)).toBe(true)
    expect(seen.claim(42, 'n2', NOW, NOW + 10)).toBe(true)
  })

  it('a nonce whose timestamp left the window is pruned when another is written (no timers)', () => {
    const seen = new SeenNonces(300)
    seen.claim(42, 'old', NOW, NOW)
    seen.claim(42, 'recent', NOW + 200, NOW + 200)
    expect(seen.size).toBe(2)
    // A los 301 s del primero: sale; el segundo sigue en su ventana.
    seen.claim(42, 'new', NOW + 301, NOW + 301)
    expect(seen.size).toBe(2)
    expect(seen.claim(42, 'recent', NOW + 200, NOW + 302)).toBe(false)
  })

  it('it never grows past its cap: the oldest go first', () => {
    const seen = new SeenNonces(300, 3)
    for (const nonce of ['a', 'b', 'c', 'd']) seen.claim(42, nonce, NOW, NOW)
    expect(seen.size).toBe(3)
    expect(seen.claim(42, 'a', NOW, NOW)).toBe(true)
  })
})
