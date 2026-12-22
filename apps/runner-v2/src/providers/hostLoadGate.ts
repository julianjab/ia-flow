/**
 * `host.pauseWhen`: un host deja de aceptar trabajo nuevo mientras su máquina está cargada —la
 * carga por CPU por encima de un umbral, o la memoria disponible por debajo de otro—, y vuelve
 * recién cuando bajó con margen y se sostuvo un rato (histéresis: si no, entraría y saldría en
 * cada lectura). Lo anuncia en sus stats (`availability`) y el runner lo trata como al tope: la
 * corrida pasa al siguiente candidato. Lo que ya corre sigue.
 *
 * Lo lee el proceso del host del sistema (`loadavg`, la memoria disponible); nada que un agente
 * pueda escribir. Sin `pauseWhen`, siempre acepta.
 */
import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { promisify } from 'node:util'
import type { HostAvailability } from '@ia-flow/provider-remote'
import type { MachineResources } from '@ia-flow/shared'

export interface PauseWhen {
  /** Carga del último minuto dividida por las CPUs. */
  loadPerCpu?: number
  /** Memoria disponible (la que el sistema puede dar sin swap), en MB. */
  freeMemoryMb?: number
  /** Cuánto tiene que sostenerse la máquina por debajo de los umbrales para volver. Default: 120. */
  resumeAfterSeconds?: number
}

/** Margen para volver: la carga tiene que bajar al 80 % del umbral, y la memoria subir al 120 %. */
const RESUME_LOAD = 0.8
const RESUME_MEMORY = 1.2
const DEFAULT_RESUME_AFTER_SECONDS = 120

export interface LoadGateDeps {
  now?: () => number
  /** La memoria disponible en bytes; `undefined` si no se pudo leer (no pausa por memoria). */
  availableMemory?: (resources: MachineResources) => Promise<number | undefined>
}

export class LoadGate {
  private paused: string | undefined
  /** Desde cuándo está por debajo de los umbrales con margen, estando en pausa. */
  private calmSince: number | undefined
  private readonly now: () => number
  private readonly availableMemory: (resources: MachineResources) => Promise<number | undefined>

  constructor(
    private readonly config: PauseWhen | undefined,
    deps: LoadGateDeps = {},
  ) {
    this.now = deps.now ?? Date.now
    this.availableMemory = deps.availableMemory ?? ((resources) => availableMemoryBytes(resources))
  }

  /** Con los recursos que se acaban de leer: si acepta trabajo nuevo. */
  async check(resources: MachineResources): Promise<HostAvailability> {
    if (!this.config) return { accepting: true }
    const { over, calm } = await this.measure(resources)
    if (over) {
      this.paused = over
      this.calmSince = undefined
    } else if (this.paused !== undefined) {
      if (!calm) this.calmSince = undefined
      else {
        this.calmSince ??= this.now()
        const resumeAfterMs =
          (this.config.resumeAfterSeconds ?? DEFAULT_RESUME_AFTER_SECONDS) * 1000
        if (this.now() - this.calmSince >= resumeAfterMs) {
          this.paused = undefined
          this.calmSince = undefined
        }
      }
    }
    return this.paused === undefined
      ? { accepting: true }
      : { accepting: false, reason: this.paused }
  }

  /** `over`: por qué pasa un umbral ahora; `calm`: si está por debajo con margen para volver. */
  private async measure(resources: MachineResources): Promise<{ over?: string; calm: boolean }> {
    const { loadPerCpu, freeMemoryMb } = this.config ?? {}
    const reasons: string[] = []
    let calm = true
    const load = resources.load
    if (loadPerCpu !== undefined && load && load.cpus > 0) {
      const perCpu = load.load1 / load.cpus
      if (perCpu > loadPerCpu) reasons.push(`carga ${perCpu.toFixed(2)} por CPU > ${loadPerCpu}`)
      if (perCpu > loadPerCpu * RESUME_LOAD) calm = false
    }
    const available = freeMemoryMb !== undefined ? await this.availableMemory(resources) : undefined
    if (freeMemoryMb !== undefined && available !== undefined) {
      const mb = available / 1024 / 1024
      if (mb < freeMemoryMb) reasons.push(`${Math.round(mb)} MB disponibles < ${freeMemoryMb}`)
      if (mb < freeMemoryMb * RESUME_MEMORY) calm = false
    }
    return reasons.length ? { over: reasons.join('; '), calm: false } : { calm }
  }
}

/** Cómo se lee la memoria del sistema (los tests la reemplazan). */
export interface MemoryIo {
  platform: NodeJS.Platform
  /** `/usr/bin/vm_stat`, por ruta absoluta: un `vm_stat` en el PATH del host lo podría dejar un
   *  agente, y esto corre cada 10 s. */
  vmStat(): Promise<string>
  meminfo(): Promise<string>
}

const execFileAsync = promisify(execFile)
const nodeIo: MemoryIo = {
  platform: process.platform,
  vmStat: async () =>
    (await execFileAsync('/usr/bin/vm_stat', [], { encoding: 'utf8', timeout: 2000 })).stdout,
  meminfo: () => readFile('/proc/meminfo', 'utf8'),
}

/**
 * La memoria que el sistema puede dar sin swap. En un contenedor con tope, lo que queda del
 * cgroup; en Linux, `MemAvailable`; en macOS, las páginas libres, inactivas, especulativas y
 * purgables de `vm_stat`. Si no se puede leer, `undefined` (no pausa por memoria): `os.freemem()`
 * no sirve de respaldo, porque en macOS no cuenta la caché y dejaría al host en pausa siempre.
 */
export async function availableMemoryBytes(
  resources: MachineResources,
  io: MemoryIo = nodeIo,
): Promise<number | undefined> {
  const memory = resources.memory
  if (memory?.source === 'cgroup') return Math.max(0, memory.total_bytes - memory.used_bytes)
  try {
    if (io.platform === 'linux') {
      const kb = /^MemAvailable:\s+(\d+) kB/m.exec(await io.meminfo())?.[1]
      return kb ? Number(kb) * 1024 : undefined
    }
    if (io.platform === 'darwin') return darwinAvailable(await io.vmStat())
  } catch {
    // No se pudo leer: no se pausa por memoria.
  }
  return undefined
}

/** De la salida de `vm_stat`: (libres + inactivas + especulativas + purgables) × tamaño de página. */
export function darwinAvailable(vmStat: string): number | undefined {
  const page = Number(/page size of (\d+) bytes/.exec(vmStat)?.[1])
  if (!page) return undefined
  const pages = (name: string) =>
    Number(new RegExp(`^Pages ${name}:\\s+(\\d+)\\.`, 'm').exec(vmStat)?.[1] ?? 0)
  return (pages('free') + pages('inactive') + pages('speculative') + pages('purgeable')) * page
}
