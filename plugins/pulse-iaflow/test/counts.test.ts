import { describe, expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { Counts } from '../src/bus/counts.js'

const H = 3_600_000
const NOW = Date.UTC(2026, 11, 2, 12)

describe('la cuenta de seen (T608)', () => {
  test('suma por tipo lo de la semana y no lo de antes', () => {
    const c = new Counts(null, NOW - 30 * 24 * H)
    c.add('ia-flow.card.done', NOW - 1 * H)
    c.add('ia-flow.card.done', NOW - 3 * 24 * H)
    c.add('ia-flow.runner.down', NOW - 2 * H)
    // hace 10 días: ya no está
    c.add('ia-flow.card.done', NOW - 10 * 24 * H)
    expect(c.seen(168, NOW)).toEqual({
      hours: 168,
      events: [
        { type: 'ia-flow.card.done', count: 2 },
        { type: 'ia-flow.runner.down', count: 1 },
      ],
    })
  })

  test('no dice más horas que las que lleva contando ni que las pedidas', () => {
    const c = new Counts(null, NOW - 30 * H)
    expect(c.seen(168, NOW).hours).toBe(30)
    expect(c.seen(5, NOW).hours).toBe(5)
    expect(c.seen(10_000, NOW).hours).toBe(30)
    expect(new Counts(null, NOW).seen(168, NOW).hours).toBe(1)
  })

  test('se guarda en 0600 y se vuelve a leer con desde cuándo cuenta', () => {
    const dir = mkdtempSync(join(tmpdir(), 'counts-'))
    const path = join(dir, 'counts.json')
    const a = new Counts(path, NOW - 48 * H)
    a.add('ia-flow.card.done', NOW - H)
    a.flush()
    expect(statSync(path).mode & 0o777).toBe(0o600)
    expect(readFileSync(path, 'utf8')).not.toContain('payload')
    const b = new Counts(path, NOW)
    expect(b.seen(168, NOW)).toEqual({
      hours: 48,
      events: [{ type: 'ia-flow.card.done', count: 1 }],
    })
  })
})
