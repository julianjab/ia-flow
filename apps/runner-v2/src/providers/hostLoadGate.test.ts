import { describe, expect, it } from 'bun:test'
import type { MachineResources } from '@ia-flow/shared'
import { RunnerFileSchema } from '../config/RunnerConfig.js'
import { availableMemoryBytes, darwinAvailable, LoadGate } from './hostLoadGate.js'

const MB = 1024 * 1024

/** Los recursos de una lectura: carga del último minuto y 4 CPUs. */
function at(load1: number): MachineResources {
  return { at: 'x', load: { load1, cpus: 4 } }
}

/** Una compuerta con reloj propio y la memoria disponible que diga `free` (MB). */
function gate(config: ConstructorParameters<typeof LoadGate>[0], free = { mb: 16_000 }) {
  let now = 0
  const g = new LoadGate(config, { now: () => now, availableMemory: () => free.mb * MB })
  return { g, tick: (seconds: number) => (now += seconds * 1000), free }
}

describe('host.pauseWhen: deja de aceptar trabajo nuevo con la máquina cargada', () => {
  it('sin pauseWhen acepta siempre, aunque la máquina esté al máximo', () => {
    const { g } = gate(undefined, { mb: 10 })
    expect(g.check(at(40))).toEqual({ accepting: true })
  })

  it('pasa el umbral de carga por CPU: en pausa, con el motivo', () => {
    const { g } = gate({ loadPerCpu: 0.8 })
    expect(g.check(at(2))).toEqual({ accepting: true })
    expect(g.check(at(4))).toEqual({
      accepting: false,
      reason: 'carga 1.00 por CPU > 0.8',
    })
  })

  it('histéresis: no vuelve justo debajo del umbral, ni antes de sostenerse resumeAfterSeconds', () => {
    const { g, tick } = gate({ loadPerCpu: 0.8, resumeAfterSeconds: 60 })
    g.check(at(4))
    // 0.75 por CPU: debajo del umbral pero arriba del 80 % (0.64): sigue en pausa.
    tick(300)
    expect(g.check(at(3)).accepting).toBe(false)
    // Con margen (0.5), recién después de 60 s seguidos.
    expect(g.check(at(2)).accepting).toBe(false)
    tick(30)
    expect(g.check(at(2)).accepting).toBe(false)
    tick(31)
    expect(g.check(at(2))).toEqual({ accepting: true })
  })

  it('un pico mientras se calma reinicia la cuenta', () => {
    const { g, tick } = gate({ loadPerCpu: 0.8, resumeAfterSeconds: 60 })
    g.check(at(4))
    g.check(at(2))
    tick(50)
    g.check(at(3)) // sin margen: la cuenta vuelve a cero
    tick(20)
    expect(g.check(at(2)).accepting).toBe(false)
    tick(61)
    expect(g.check(at(2)).accepting).toBe(true)
  })

  it('poca memoria disponible: en pausa; vuelve con el 120 % del umbral', () => {
    const { g, tick, free } = gate({ freeMemoryMb: 4096, resumeAfterSeconds: 0 }, { mb: 3000 })
    expect(g.check(at(0))).toEqual({ accepting: false, reason: '3000 MB disponibles < 4096' })
    free.mb = 4500 // arriba del umbral, debajo del 120 % (4915)
    tick(1)
    expect(g.check(at(0)).accepting).toBe(false)
    free.mb = 6000
    expect(g.check(at(0))).toEqual({ accepting: true })
  })

  it('sin poder leer la memoria, no pausa por memoria', () => {
    const g = new LoadGate({ freeMemoryMb: 4096 }, { availableMemory: () => undefined })
    expect(g.check(at(0))).toEqual({ accepting: true })
  })
})

describe('la memoria disponible', () => {
  it('en macOS suma libres, inactivas, especulativas y purgables de vm_stat', () => {
    const vmStat = `Mach Virtual Memory Statistics: (page size of 16384 bytes)
Pages free:                               10000.
Pages active:                            500000.
Pages inactive:                          200000.
Pages speculative:                         5000.
Pages throttled:                              0.
Pages wired down:                        150000.
Pages purgeable:                           1000.
`
    expect(darwinAvailable(vmStat)).toBe((10000 + 200000 + 5000 + 1000) * 16384)
    expect(darwinAvailable('sin tamaño de página')).toBeUndefined()
  })

  it('en un contenedor con tope, lo que queda del cgroup', () => {
    const resources: MachineResources = {
      at: 'x',
      memory: { used_bytes: 3 * 1024 * MB, total_bytes: 5 * 1024 * MB, source: 'cgroup' },
    }
    expect(availableMemoryBytes(resources)).toBe(2 * 1024 * MB)
  })
})

describe('host.pauseWhen en la config', () => {
  const base = { host: { name: 'dev-alice', runner: 'https://runner.example.com' } }
  it('acepta los umbrales y rechaza uno vacío', () => {
    expect(
      RunnerFileSchema.safeParse({
        ...base,
        host: { ...base.host, pauseWhen: { loadPerCpu: 0.8, freeMemoryMb: 4096 } },
      }).success,
    ).toBe(true)
    const empty = RunnerFileSchema.safeParse({ ...base, host: { ...base.host, pauseWhen: {} } })
    expect(empty.success).toBe(false)
  })
})
