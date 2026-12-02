/**
 * Cuántas veces salió cada evento por día, para la op `seen` de `control.sock` (docs/plugins.md de pulse-term,
 * «La cuenta de cada evento»): «Cuándo pasa» de Ajustes › Flujo muestra la cuenta de la semana. El diario guarda
 * pocas horas (`journal_hours`), así que la cuenta va aparte: un número por día (UTC) y tipo, 8 días, sin nada del
 * payload. Se guarda en `counts.json` (`0600`) medio segundo después del último cambio y al apagarse; sin archivo
 * (los tests), sólo en memoria.
 */
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'

/** Los días que se guardan: la semana y el de hoy. */
const KEEP_DAYS = 8
const HOUR = 3_600_000
const DAY = 24 * HOUR

export type Seen = { hours: number; events: { type: string; count: number }[] }

function dayOf(at: number): string {
  return new Date(at).toISOString().slice(0, 10).replace(/-/g, '')
}

function startOf(day: string): number {
  return Date.UTC(+day.slice(0, 4), +day.slice(4, 6) - 1, +day.slice(6, 8))
}

export class Counts {
  private days = new Map<string, Map<string, number>>()
  /** Desde cuándo cuenta: la respuesta no dice más horas que las que lleva contando. */
  private started: number
  private timer: ReturnType<typeof setTimeout> | null = null

  constructor(
    private readonly path: string | null,
    now = Date.now(),
  ) {
    this.started = now
    if (!path || !existsSync(path)) return
    try {
      this.load(JSON.parse(readFileSync(path, 'utf8')), now)
    } catch {}
  }

  add(type: string, at: number): void {
    const day = dayOf(at)
    const m = this.days.get(day) ?? new Map<string, number>()
    m.set(type, (m.get(type) ?? 0) + 1)
    this.days.set(day, m)
    this.prune(at)
    this.schedule()
  }

  /**
   * Lo de las últimas `hours` horas (como mucho los 8 días), por día: entra cada día que toca el período. `hours`
   * de la respuesta es lo que cubre de verdad: no más que lo pedido ni que lo que lleva contando.
   */
  seen(hours: number, now = Date.now()): Seen {
    const want = Math.min(Math.max(1, Math.floor(hours) || 1), KEEP_DAYS * 24)
    const cut = now - want * HOUR
    const sum = new Map<string, number>()
    for (const [day, types] of this.days) {
      if (startOf(day) + DAY <= cut) continue
      for (const [t, n] of types) sum.set(t, (sum.get(t) ?? 0) + n)
    }
    const counting = Math.max(1, Math.ceil((now - this.started) / HOUR))
    return {
      hours: Math.min(want, counting),
      events: [...sum]
        .map(([type, count]) => ({ type, count }))
        .sort((a, b) => b.count - a.count || a.type.localeCompare(b.type)),
    }
  }

  flush(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    if (!this.path) return
    const days = Object.fromEntries([...this.days].map(([d, m]) => [d, Object.fromEntries(m)]))
    const tmp = `${this.path}.tmp`
    try {
      writeFileSync(tmp, `${JSON.stringify({ started: this.started, days })}\n`, { mode: 0o600 })
      renameSync(tmp, this.path)
    } catch {}
  }

  /** Lo de `counts.json`; lo que no tiene la forma se ignora. */
  private load(raw: any, now: number): void {
    if (typeof raw?.started === 'number' && raw.started <= now) this.started = raw.started
    for (const [day, types] of Object.entries(raw?.days ?? {})) {
      if (!/^\d{8}$/.test(day)) continue
      const m = new Map<string, number>()
      for (const [t, n] of Object.entries(types ?? {}))
        if (typeof n === 'number' && n > 0) m.set(t, n)
      this.days.set(day, m)
    }
    this.prune(now)
  }

  private prune(now: number): void {
    const oldest = dayOf(now - (KEEP_DAYS - 1) * DAY)
    for (const day of this.days.keys()) if (day < oldest) this.days.delete(day)
  }

  private schedule(): void {
    if (!this.path || this.timer) return
    this.timer = setTimeout(() => this.flush(), 500)
    this.timer.unref?.()
  }
}
