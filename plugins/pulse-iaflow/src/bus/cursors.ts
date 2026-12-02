/**
 * El cursor de cada suscriptor con nombre (el de pulse-slackd, docs/slack.md de pulse-term): hasta qué `seq` confirmó que procesó
 * (`ack`). Con `since: "cursor"`, al volver recibe lo de después. Sólo avanza. Se guarda en `cursors.json` (`0600`)
 * medio segundo después del último cambio, y al apagarse; sin archivo (los tests), sólo en memoria.
 */
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'

export class Cursors {
  private readonly map = new Map<string, number>()
  private timer: ReturnType<typeof setTimeout> | null = null

  constructor(private readonly path: string | null) {
    if (!path || !existsSync(path)) return
    try {
      const raw = JSON.parse(readFileSync(path, 'utf8'))
      for (const [k, v] of Object.entries(raw ?? {}))
        if (typeof v === 'number' && v >= 0) this.map.set(k, v)
    } catch {}
  }

  get(name: string): number | null {
    return this.map.get(name) ?? null
  }

  /** Avanza el cursor de `name` hasta `seq`; uno menor o igual no hace nada. Devuelve el que quedó. */
  advance(name: string, seq: number): number {
    const now = this.map.get(name) ?? 0
    if (seq <= now) return now
    this.map.set(name, seq)
    this.schedule()
    return seq
  }

  /** El mayor de todos: el seq nuevo tiene que pasarlo, aunque el diario ya se haya borrado. */
  get max(): number {
    return Math.max(0, ...this.map.values())
  }

  all(): Record<string, number> {
    return Object.fromEntries(this.map)
  }

  flush(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    if (!this.path) return
    const tmp = `${this.path}.tmp`
    try {
      writeFileSync(tmp, `${JSON.stringify(this.all())}\n`, { mode: 0o600 })
      renameSync(tmp, this.path)
    } catch {}
  }

  private schedule(): void {
    if (!this.path || this.timer) return
    this.timer = setTimeout(() => this.flush(), 500)
    this.timer.unref?.()
  }
}
