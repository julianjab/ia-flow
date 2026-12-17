import { describe, expect, it } from 'bun:test'
import { pruneInBackground, startPruning } from './pruneScheduler.js'

/** Timers a mano: `fire()` corre el próximo programado. */
function fakeTimers() {
  const pending: { fn: () => void; ms: number }[] = []
  return {
    pending,
    timers: {
      setTimeout: (fn: () => void, ms: number) => {
        const entry = { fn, ms }
        pending.push(entry)
        return entry
      },
      clearTimeout: (timer: unknown) => {
        const i = pending.indexOf(timer as (typeof pending)[number])
        if (i >= 0) pending.splice(i, 1)
      },
    },
    fire: () => pending.shift()?.fn(),
  }
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('pruneInBackground', () => {
  it('cede el turno entre cada paso: lo que llega en el medio no espera la poda entera', async () => {
    const log: string[] = []
    function* steps() {
      for (let i = 0; i < 3; i++) {
        log.push(`lote ${i}`)
        yield { traces: 1 }
      }
    }
    const ran = await pruneInBackground(steps(), async () => {
      log.push('cede')
    })
    expect(ran).toBe(3)
    expect(log).toEqual(['lote 0', 'cede', 'lote 1', 'cede', 'lote 2', 'cede'])
  })
})

describe('startPruning', () => {
  it('no poda al arrancar: la primera va con su espera, y después cada tanto', async () => {
    const { pending, timers, fire } = fakeTimers()
    let runs = 0
    const stop = startPruning({
      steps: () => {
        runs++
        return [1, 2]
      },
      log: () => {},
      firstDelayMs: 30_000,
      everyMs: 3_600_000,
      timers,
      yieldTurn: async () => {},
    })
    expect(runs).toBe(0)
    expect(pending.map((timer) => timer.ms)).toEqual([30_000])
    fire()
    await settle()
    expect(runs).toBe(1)
    // La siguiente se programa recién cuando terminó ésta: nunca dos a la vez.
    expect(pending.map((timer) => timer.ms)).toEqual([3_600_000])
    stop()
    expect(pending).toEqual([])
  })

  it('una poda que falla se loguea y la siguiente sigue programada', async () => {
    const { pending, timers, fire } = fakeTimers()
    const lines: string[] = []
    startPruning({
      steps: () => {
        throw new Error('database is locked')
      },
      log: (line) => lines.push(line),
      timers,
      yieldTurn: async () => {},
    })
    fire()
    await settle()
    expect(lines).toEqual(['poda de la base: Error: database is locked'])
    expect(pending).toHaveLength(1)
  })

  it('no anota «lotes» si la poda no cambió nada', async () => {
    const { timers, fire } = fakeTimers()
    const lines: string[] = []
    startPruning({
      steps: () => [{ traces: 0, events: 0 }, undefined, { payloads: 0 }],
      log: (line) => lines.push(line),
      timers,
      yieldTurn: async () => {},
    })
    fire()
    await settle()
    expect(lines).toEqual([])
  })
})
