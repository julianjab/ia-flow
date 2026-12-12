import { describe, expect, it } from 'vitest'
import { createEvent } from '../../events/DomainEvent.js'
import { canonicalKeyTemplate, concurrencyKey, keyMatches } from '../ConcurrencyKey.js'

const event = (payload: Record<string, unknown>) => createEvent('acme.lead', payload)

describe('concurrencyKey', () => {
  it('carries its canonical template next to the value', () => {
    expect(concurrencyKey('{{ issue.number }}', event({ issue: { number: 2 } }))).toBe(
      'key:{{issue.number}}=2',
    )
    expect(canonicalKeyTemplate('  lead-{{  lead_id }} ')).toBe('lead-{{lead_id}}')
  })

  it('two templates with the same value give different keys', () => {
    const both = event({ issue: { number: 2 }, lead_id: 2 })
    expect(concurrencyKey('{{issue.number}}', both)).not.toBe(concurrencyKey('{{lead_id}}', both))
  })

  it('a template that does not resolve gives a key of the event alone', () => {
    const missing = event({})
    expect(concurrencyKey('{{lead_id}}', missing)).toBe(`event:${missing.id}`)
  })
})

describe('keyMatches', () => {
  it('finds the template inside the key, even with "=" in the template or the value', () => {
    expect(keyMatches('key:{{lead_id}}=7', event({ lead_id: 7 }))).toBe(true)
    expect(keyMatches('key:{{lead_id}}=7', event({ lead_id: 8 }))).toBe(false)
    // La plantilla `a={{x}}` con x = `b=c` da el valor `a=b=c`.
    expect(keyMatches('key:a={{x}}=a=b=c', event({ x: 'b=c' }))).toBe(true)
  })

  it('ignores the engine keys and the keys of a lone event', () => {
    expect(keyMatches('[["issue",7]]', event({}))).toBe(false)
    expect(keyMatches('event:abc', event({}))).toBe(false)
  })
})
