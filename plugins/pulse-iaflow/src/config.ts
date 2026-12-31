/**
 * Dónde vive pulse-iaflow y qué se puede ajustar. Todo en `PULSE_IAFLOW_HOME` (por omisión
 * `~/Library/Application Support/pulse-term/iaflow/`, junto a los demás plugins de pulse-term):
 * `control.sock`, `journal/` (el diario), `cache.json`, `cursors.json`, `asks.json`, `dirs.json` (el
 * checkout de cada repo para «⤓ Aquí»), `config.json` y `iaflowd.log`. Un `config.json` que falta o no se entiende da los valores por omisión.
 */
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

export const DEFAULT_RUNNER_URL = 'https://ia-flow.ss.lahaus.com'

export type Config = {
  /** La API del runner (`IA_FLOW_API_URL` la pisa). */
  runner_url: string
  /** Cuánto guarda el diario. */
  journal_hours: number
  /** Una card que pasa este costo publica `ia-flow.cost` (y avisa). */
  card_usd: number
  /** Minutos en la etapa a partir de los cuales el tiempo sale en `warn`. */
  stage_limit_min: Record<string, number>
  /** Las columnas que la vista muestra, en el orden del tablero. */
  stages: string[]
  /** La carpeta donde «⤓ Aquí» abre la sesión local con la card. */
  claim_cwd: string
  /** El link a la traza de una ejecución; `{trace_id}` se reemplaza. Vacío: sin «traza ↗». */
  trace_url: string
  /** El grupo de pulse-term cuya ★ hace de custodia si ninguna sesión tiene `meta.role=custodia`. */
  custodia_group: string
  /** Preguntarle a Julián (`ask`) por PRDs, merges y dudas. */
  asks: boolean
  /** Cuentas automáticas que GitHub da como personas, separadas por comas: su aprobación no deja mergear. */
  review_bots: string
}

export const DEFAULTS: Config = {
  runner_url: DEFAULT_RUNNER_URL,
  journal_hours: 48,
  card_usd: 5,
  stage_limit_min: { Refine: 60, Refined: 240, Build: 180, Review: 120 },
  stages: ['Refine', 'Refined', 'Build', 'Review'],
  claim_cwd: '~',
  trace_url: '',
  custodia_group: '',
  asks: true,
  review_bots: 'ai-agents-lahaus',
}

export function homeDir(env: NodeJS.ProcessEnv = process.env): string {
  return (
    env.PULSE_IAFLOW_HOME ??
    join(homedir(), 'Library', 'Application Support', 'pulse-term', 'iaflow')
  )
}

export const paths = (home: string) => ({
  home,
  socket: env('PULSE_IAFLOW_SOCK') ?? join(home, 'control.sock'),
  journal: join(home, 'journal'),
  cache: join(home, 'cache.json'),
  cursors: join(home, 'cursors.json'),
  counts: join(home, 'counts.json'),
  asks: join(home, 'asks.json'),
  dirs: join(home, 'dirs.json'),
  config: join(home, 'config.json'),
  log: join(home, 'iaflowd.log'),
})

function env(name: string): string | undefined {
  const v = process.env[name]
  return v ? v : undefined
}

/** El runner va por https; http sólo contra esta Mac (los tests, un runner local). */
export function safeRunnerUrl(url: string): boolean {
  try {
    const u = new URL(url)
    if (u.protocol === 'https:') return true
    return u.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname)
  } catch {
    return false
  }
}

export class ConfigError extends Error {}

/** Lo que está mal en la config (para `self status`); vacío si nada. */
export function configProblems(cfg: Config): string[] {
  return safeRunnerUrl(cfg.runner_url)
    ? []
    : [`el runner tiene que ir por https (o http a localhost): ${cfg.runner_url}`]
}

/**
 * La config de la carpeta, con lo que falte por omisión. Con `strict` (el daemon y las acciones),
 * un runner sin https lanza; sin él, vuelve igual para que Ajustes la muestre y se pueda corregir.
 */
export function loadConfig(
  path: string | null,
  envVars: NodeJS.ProcessEnv = process.env,
  opts: { strict?: boolean } = {},
): Config {
  let raw: Partial<Config> = {}
  if (path && existsSync(path)) {
    try {
      const parsed = JSON.parse(readFileSync(path, 'utf8'))
      if (parsed && typeof parsed === 'object') raw = parsed
    } catch {}
  }
  const cfg = { ...DEFAULTS, ...raw }
  cfg.stage_limit_min = { ...DEFAULTS.stage_limit_min, ...(raw.stage_limit_min ?? {}) }
  if (envVars.IA_FLOW_API_URL) cfg.runner_url = envVars.IA_FLOW_API_URL
  cfg.runner_url = cfg.runner_url.replace(/\/+$/, '')
  const problem = configProblems(cfg)[0]
  if (problem && opts.strict !== false) throw new ConfigError(problem)
  return cfg
}

/** Guarda una clave (`config set`); devuelve la config que quedó. */
export function saveKey(path: string, key: string, value: unknown): Config {
  if (!(key in DEFAULTS)) throw new Error(`no hay una clave ${key}`)
  if (key === 'runner_url' && (typeof value !== 'string' || !safeRunnerUrl(value)))
    throw new ConfigError('el runner tiene que ir por https (o http a localhost)')
  let raw: Record<string, unknown> = {}
  if (existsSync(path)) {
    try {
      raw = JSON.parse(readFileSync(path, 'utf8')) ?? {}
    } catch {}
  }
  raw[key] = value
  const tmp = `${path}.tmp`
  writeFileSync(tmp, `${JSON.stringify(raw, null, 2)}\n`, { mode: 0o600 })
  renameSync(tmp, path)
  return loadConfig(path)
}
