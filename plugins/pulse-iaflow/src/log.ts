/**
 * El log de pulse-iaflowd (`iaflowd.log`, `0600`): una línea por cosa que pasó, con su hora. Nunca un
 * token, el texto de un PRD ni la respuesta de Julián: sólo qué, de qué card y cómo terminó. Se
 * corta solo a la mitad pasado 1 MB. Sin archivo (los tests), en memoria.
 */
import { appendFileSync, existsSync, readFileSync, statSync, writeFileSync } from 'node:fs'

const MAX = 1024 * 1024

/** Lo que parezca un secreto se tapa antes de escribir: tokens de GitHub y valores largos. */
export function redact(line: string): string {
  return line
    .replace(/\b(gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g, '«secreto»')
    .replace(
      /(token|authorization|x-ia-flow-token|x-github-token)(["'\s:=]+)[^\s"',]+/gi,
      '$1$2«secreto»',
    )
}

export class Log {
  readonly lines: string[] = []

  constructor(private readonly path: string | null) {}

  write(msg: string): void {
    const line = `${new Date().toISOString()} ${redact(msg)}`
    if (!this.path) {
      this.lines.push(line)
      return
    }
    try {
      if (existsSync(this.path) && statSync(this.path).size > MAX) {
        const keep = readFileSync(this.path, 'utf8').slice(-MAX / 2)
        writeFileSync(this.path, keep, { mode: 0o600 })
      }
      appendFileSync(this.path, `${line}\n`, { mode: 0o600 })
    } catch {}
  }
}
