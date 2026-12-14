import { describe, expect, it } from 'vitest'
import { RunDeadline } from '../deadline.js'

const MINUTE = 60_000
const START = Date.UTC(2026, 11, 13, 10, 55, 30)

function deadline(minutes: number) {
  let now = START
  const run = new RunDeadline({ minutes, now: () => now })
  /** Lleva el reloj a "faltan `ms`" y devuelve el aviso, si hay. */
  const at = (ms: number) => {
    now = run.at - ms
    return run.warning()
  }
  return { run, at }
}

describe('RunDeadline', () => {
  it('fija la hora de corte al crearse, y cuenta lo que falta', () => {
    const { run } = deadline(120)
    expect(run.at).toBe(START + 120 * MINUTE)
    expect(run.remainingMs()).toBe(120 * MINUTE)
    expect(run.remainingMs(START + 30 * MINUTE)).toBe(90 * MINUTE)
    expect(run.remainingMs(run.at + 1)).toBe(0)
  })

  it('el brief dice el límite en minutos y la hora de corte en UTC', () => {
    const brief = deadline(90).run.brief()
    expect(brief).toContain('**90 min**')
    expect(brief).toContain('se corta a las 12:25 UTC (`2026-12-13T12:25:30Z`)')
    expect(brief).toContain('`date -u`')
  })

  it('avisa una vez a ≤15 min y una vez a ≤5 min del corte', () => {
    const { at } = deadline(120)
    expect(at(60 * MINUTE)).toBeUndefined()
    expect(at(15 * MINUTE + 1)).toBeUndefined()

    const first = at(15 * MINUTE)
    expect(first).toContain('te quedan ~15 min (corte a las 12:55 UTC)')
    expect(at(14 * MINUTE)).toBeUndefined()
    expect(at(6 * MINUTE)).toBeUndefined()

    const second = at(5 * MINUTE)
    expect(second).toContain('te quedan ~5 min')
    expect(at(4 * MINUTE)).toBeUndefined()
    expect(at(30_000)).toBeUndefined()
  })

  it('si los dos umbrales se cruzaron desde el último hook, avisa una sola vez', () => {
    const { at } = deadline(120)
    expect(at(3 * MINUTE)).toContain('te quedan ~3 min')
    expect(at(2 * MINUTE)).toBeUndefined()
  })

  it('en un timeout corto los umbrales se escalan (25 % y 10 % del total)', () => {
    const { at } = deadline(4)
    expect(at(2 * MINUTE)).toBeUndefined()
    expect(at(MINUTE + 1)).toBeUndefined()
    expect(at(MINUTE)).toContain('te quedan ~1 min')
    expect(at(30_000)).toBeUndefined()
    expect(at(24_000)).toContain('te quedan ~1 min')
    expect(at(10_000)).toBeUndefined()
  })

  it('en un timeout corto que se mira tarde, un solo aviso', () => {
    const { at } = deadline(4)
    expect(at(20_000)).toBeDefined()
    expect(at(10_000)).toBeUndefined()
  })

  it('vencido el plazo no avisa: ya se corta', () => {
    const { at } = deadline(120)
    expect(at(0)).toBeUndefined()
    expect(at(-MINUTE)).toBeUndefined()
  })
})
