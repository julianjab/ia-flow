/**
 * El diario: cada evento publicado, con su `seq`, para que un suscriptor que estuvo caído recupere
 * lo que se perdió (`since: "cursor"`) y para que un reinicio siga contando donde iba. Un archivo
 * por hora (`journal/AAAAMMDDHH.jsonl`, UTC, `0600`), una línea por envelope; se queda `hours` horas
 * (48 por omisión) y lo viejo se borra entero. Como el de pulse-slackd. Sin carpeta (los tests),
 * sólo en memoria.
 */
import {
  appendFileSync,
  chmodSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  unlinkSync,
} from 'node:fs'
import { join } from 'node:path'

import type { Envelope } from './envelope.js'

const FILE = /^(\d{10})\.jsonl$/
const HOUR = 3_600_000

export function hourOf(at: number): string {
  return new Date(at).toISOString().slice(0, 13).replace(/[-T]/g, '')
}

export function hourStart(name: string): number | null {
  const m = FILE.exec(name)
  if (!m) return null
  const s = m[1] as string
  return Date.UTC(+s.slice(0, 4), +s.slice(4, 6) - 1, +s.slice(6, 8), +s.slice(8, 10))
}

export class Journal {
  private entries: Envelope[] = []

  constructor(
    private readonly dir: string | null,
    private readonly hours: number,
  ) {}

  load(now = Date.now()): void {
    this.entries = []
    if (!this.dir) return
    mkdirSync(this.dir, { recursive: true, mode: 0o700 })
    for (const name of this.files(now)) {
      for (const line of readFileSync(join(this.dir, name), 'utf8').split('\n')) {
        if (!line.trim()) continue
        try {
          const e = JSON.parse(line) as Envelope
          if (typeof e?.seq === 'number') this.entries.push(e)
        } catch {}
      }
    }
    this.entries.sort((a, b) => a.seq - b.seq)
    this.prune(now)
  }

  append(e: Envelope): void {
    this.entries.push(e)
    if (!this.dir) return
    const file = join(this.dir, `${hourOf(e.at)}.jsonl`)
    try {
      mkdirSync(this.dir, { recursive: true, mode: 0o700 })
      appendFileSync(file, `${JSON.stringify(e)}\n`, { mode: 0o600 })
      chmodSync(file, 0o600)
    } catch {
      // un disco lleno no tira al daemon: se reparte igual, sólo no se podrá reenviar
    }
  }

  since(seq: number): Envelope[] {
    let lo = 0
    let hi = this.entries.length
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if ((this.entries[mid] as Envelope).seq <= seq) lo = mid + 1
      else hi = mid
    }
    return this.entries.slice(lo)
  }

  /** Los de un tipo desde `from` (ms): lo que la vista «Hoy» saca del diario. */
  ofType(type: string, from: number): Envelope[] {
    return this.entries.filter((e) => e.type === type && e.at >= from)
  }

  get last(): number {
    return this.entries.at(-1)?.seq ?? 0
  }

  get first(): number | null {
    return this.entries[0]?.seq ?? null
  }

  get size(): number {
    return this.entries.length
  }

  prune(now = Date.now()): void {
    const cut = now - this.hours * HOUR
    const i = this.entries.findIndex((e) => e.at >= cut)
    this.entries = i < 0 ? [] : this.entries.slice(i)
    if (!this.dir) return
    let names: string[] = []
    try {
      names = readdirSync(this.dir)
    } catch {
      return
    }
    for (const name of names) {
      const start = hourStart(name)
      if (start !== null && start + HOUR <= cut) {
        try {
          unlinkSync(join(this.dir, name))
        } catch {}
      }
    }
  }

  private files(now: number): string[] {
    const cut = now - this.hours * HOUR
    return readdirSync(this.dir as string)
      .filter((n) => {
        const start = hourStart(n)
        return start !== null && start + HOUR > cut
      })
      .sort()
  }
}
