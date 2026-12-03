/**
 * El I/O de las carpetas de «⤓ Aquí» (pulse-term T685; lo que decide está en `pulse/dirs.ts`): lee
 * `~/.claude.json` y la config de pulse-term sólo cuando cambian, recuerda en `dirs.json` los checkouts
 * que vio en los paneles y marca una carpeta como de confianza para Claude Code (`trust`).
 */
import { existsSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'

import type { Pane } from '../pulse/custodia.js'
import {
  type ClaimDir,
  checkoutsOf,
  type Dirs,
  dirFor,
  trusted,
  workDirsOf,
} from '../pulse/dirs.js'

const key = (repo: string) => repo.trim().toLowerCase()

/** La config global de Claude Code. */
export function claudeConfigFile(env: NodeJS.ProcessEnv = process.env): string {
  return env.CLAUDE_CONFIG_DIR
    ? join(env.CLAUDE_CONFIG_DIR, '.claude.json')
    : join(homedir(), '.claude.json')
}

/** La config de pulse-term (`PULSE_TERM_CONFIG`, o la de XDG). */
export function pulseConfigFile(env: NodeJS.ProcessEnv = process.env): string {
  if (env.PULSE_TERM_CONFIG) return env.PULSE_TERM_CONFIG
  const base = env.XDG_CONFIG_HOME || join(homedir(), '.config')
  return join(base, 'pulse-term', 'config.toml')
}

/**
 * Marca `dir` como de confianza en la config de Claude Code, como `pulse-term-claude trust`: si ya lo
 * está (ella o una de arriba) no toca nada; si no, escribe de forma atómica sin cambiar nada más.
 * Devuelve si escribió.
 */
export function trust(file: string, dir: string): boolean {
  const text = existsSync(file) ? readFileSync(file, 'utf8') : '{}'
  const config = JSON.parse(text) as Record<string, unknown>
  const abs = resolve(dir)
  if (trusted(config, abs)) return false
  const projects = (config.projects ?? {}) as Record<string, Record<string, unknown>>
  projects[abs] = { ...(projects[abs] ?? {}), hasTrustDialogAccepted: true }
  config.projects = projects
  const mode = existsSync(file) ? statSync(file).mode & 0o777 : 0o600
  const tmp = `${file}.pulse-iaflow.tmp`
  writeFileSync(tmp, `${JSON.stringify(config, null, 2)}\n`, { mode })
  renameSync(tmp, file)
  return true
}

/**
 * Lo que resuelve las carpetas con I/O: lee `~/.claude.json` y la config de pulse-term sólo si
 * cambiaron (la de Claude puede pesar varios MB y la vista se pide seguido), y recuerda en `dirs.json`
 * los checkouts que vio en los paneles.
 */
export class ClaimDirs {
  private seen: Dirs = {}
  private remembered: Dirs
  private claude = { mtime: -1, config: {} as unknown }
  private pulse = { mtime: -1, dirs: {} as Dirs }

  /** `file`: `dirs.json` (`null`, sólo en memoria). */
  constructor(
    private readonly file: string | null,
    private readonly env: NodeJS.ProcessEnv = process.env,
  ) {
    this.remembered = file ? readJson(file) : {}
  }

  /** Lo que se ve en los paneles ahora; lo nuevo queda recordado. */
  update(panes: Pane[]): void {
    this.seen = checkoutsOf(panes)
    const next = { ...this.remembered, ...this.seen }
    if (JSON.stringify(next) === JSON.stringify(this.remembered)) return
    this.remembered = next
    if (!this.file) return
    try {
      writeFileSync(this.file, `${JSON.stringify(next, null, 2)}\n`, { mode: 0o600 })
    } catch {}
  }

  /** La carpeta de cada repo que tenga una, con su confianza. */
  resolve(repos: string[]): Record<string, ClaimDir> {
    const sources = [this.seen, this.remembered, this.workDirs()]
    const config = this.claudeConfig()
    const out: Record<string, ClaimDir> = {}
    for (const repo of new Set(repos)) {
      const dir = dirFor(repo, sources)
      if (dir && existsSync(dir)) out[key(repo)] = { dir, trusted: trusted(config, dir) }
    }
    return out
  }

  private workDirs(): Dirs {
    const file = pulseConfigFile(this.env)
    const mtime = mtimeOf(file)
    if (mtime !== this.pulse.mtime) {
      this.pulse = { mtime, dirs: mtime < 0 ? {} : workDirsOf(readFileSync(file, 'utf8')) }
    }
    return this.pulse.dirs
  }

  private claudeConfig(): unknown {
    const file = claudeConfigFile(this.env)
    const mtime = mtimeOf(file)
    if (mtime !== this.claude.mtime) {
      let config: unknown = {}
      try {
        config = mtime < 0 ? {} : JSON.parse(readFileSync(file, 'utf8'))
      } catch {}
      this.claude = { mtime, config }
    }
    return this.claude.config
  }
}

function mtimeOf(file: string): number {
  try {
    return statSync(file).mtimeMs
  } catch {
    return -1
  }
}

function readJson(file: string): Dirs {
  try {
    const v = JSON.parse(readFileSync(file, 'utf8'))
    return v && typeof v === 'object' ? (v as Dirs) : {}
  } catch {
    return {}
  }
}
