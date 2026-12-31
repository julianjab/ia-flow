/**
 * Dónde están los programas que corre pulse-iaflowd (pulse-term/T1470). Como LaunchAgent nace con el
 * `PATH` de launchd (`/usr/bin:/bin:/usr/sbin:/sbin`), sin `gh`; y `pulse-agent` no está en ningún `PATH`: viene
 * dentro de PulseTerm.app.
 */
import { statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

/** Las carpetas de programas del usuario, las mismas que suma pulse-term (`plugins::user_path`). */
const userDirs = (home: string) => [
  join(home, '.local/bin'),
  '/opt/homebrew/bin',
  '/usr/local/bin',
  join(home, '.cargo/bin'),
]

/** Dónde puede estar PulseTerm.app: la del usuario (`app/install.sh`) y la de toda la Mac. */
export const appDirs = (home = homedir()): string[] =>
  [join(home, 'Applications'), '/Applications'].map((d) => join(d, 'PulseTerm.app/Contents/MacOS'))

/** `path` con las carpetas de programas del usuario al final, sin repetir. Puro. */
export function userPath(path: string | undefined, home = homedir()): string {
  const dirs = (path ?? '').split(':').filter(Boolean)
  return [...new Set([...dirs, ...userDirs(home)])].join(':')
}

const isFile = (p: string): boolean => {
  try {
    return statSync(p).isFile()
  } catch {
    return false
  }
}

export type Where = { env?: NodeJS.ProcessEnv; home?: string; apps?: string[] }

/**
 * `pulse-agent`: el de `PULSE_AGENT` si está, tal cual (aunque no exista: el error lo nombra); si no, el de
 * PulseTerm.app, que se actualiza con la app; si no, el del `PATH`. `null` si no está en ninguno.
 */
export function findPulseAgent(w: Where = {}): string | null {
  const env = w.env ?? process.env
  if (env.PULSE_AGENT) return env.PULSE_AGENT
  const home = w.home ?? homedir()
  const dirs = [...(w.apps ?? appDirs(home)), ...userPath(env.PATH, home).split(':')]
  return dirs.map((d) => join(d, 'pulse-agent')).find(isFile) ?? null
}
