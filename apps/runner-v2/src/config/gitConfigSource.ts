/**
 * La config del runner leída de un repo de git en vez de venir dentro de la imagen: un repo, una
 * carpeta y una rama (`IA_FLOW_CONFIG_REPO`, `IA_FLOW_CONFIG_PATH`, `IA_FLOW_CONFIG_REF`). El
 * runner la clona en `IA_FLOW_HOME` (sólo esa carpeta) y cada tanto la vuelve a traer.
 *
 * Agentes y pipelines se recargan solos cuando cambian sus archivos (`YamlDefinitionSource`). Lo
 * que el runner lee una sola vez al arrancar —el board, las actions, los repos, `runner.yaml`—
 * pide reiniciar: con `IA_FLOW_CONFIG_RESTART=1` el proceso sale y su supervisor lo levanta con
 * la config nueva; sin eso, se avisa en el log.
 *
 * El token de GitHub va como header de cada comando que sale a la red, nunca en la URL ni en la
 * config del clon.
 */
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join, posix } from 'node:path'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

/** Corre `git` con esos argumentos y devuelve su stdout. Inyectable para los tests. */
export type Git = (args: string[], cwd?: string) => Promise<string>

export const runGit: Git = async (args, cwd) => {
  const { stdout } = await execFileAsync('git', args, {
    ...(cwd ? { cwd } : {}),
    maxBuffer: 16 * 1024 * 1024,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
  })
  return stdout.trim()
}

export interface GitConfigSourceOptions {
  /** `owner/repo` de GitHub, o una URL de git completa (un `file://` en los tests). */
  repo: string
  /** La carpeta dentro del repo que tiene el `runner.yaml`. Vacía: la raíz. */
  path: string
  ref: string
  /** Dónde vive el clon. */
  dir: string
  /** Un token de GitHub para clonar un repo privado. Sin él, se clona sin credencial. */
  token?: () => Promise<string | undefined>
  git?: Git
}

export interface ConfigSync {
  head: string
  /** Los archivos de la carpeta que cambiaron desde la lectura anterior, relativos a ella. */
  changed: string[]
  /** Si alguno es de los que el runner sólo lee al arrancar. */
  needsRestart: boolean
}

/** Lo que el runner no relee en caliente: `runner.yaml`, un `project.yaml`, sus actions y repos. */
export function needsRestart(changed: string[]): boolean {
  return changed.some((file) => {
    const name = posix.basename(file)
    return name === 'runner.yaml' || name === 'project.yaml' || /(^|\/)(actions|repos)\//.test(file)
  })
}

function remoteUrl(repo: string): string {
  return /^[\w.-]+\/[\w.-]+$/.test(repo) ? `https://github.com/${repo}.git` : repo
}

function normalizePath(path: string): string {
  return path.replace(/^\/+|\/+$/g, '')
}

export class GitConfigSource {
  private readonly git: Git
  private readonly path: string

  constructor(private readonly options: GitConfigSourceOptions) {
    this.git = options.git ?? runGit
    this.path = normalizePath(options.path)
  }

  /** La carpeta local con la config (la que se le pasa a `loadRunnerConfig`). */
  configPath(): string {
    return this.path ? join(this.options.dir, this.path) : this.options.dir
  }

  describe(): string {
    return `${this.options.repo}${this.path ? `/${this.path}` : ''}@${this.options.ref}`
  }

  /** Deja el clon al día (lo crea si no está) y devuelve el commit leído. */
  async ensure(): Promise<string> {
    if (!existsSync(join(this.options.dir, '.git'))) await this.clone()
    else await this.pull()
    return this.head()
  }

  /** Trae lo nuevo de la rama y dice qué cambió en la carpeta. */
  async sync(): Promise<ConfigSync> {
    const before = await this.head()
    await this.pull()
    const head = await this.head()
    if (head === before) return { head, changed: [], needsRestart: false }
    const diff = await this.git(
      ['diff', '--name-only', before, head, '--', this.path || '.'],
      this.options.dir,
    )
    const changed = diff
      .split('\n')
      .filter(Boolean)
      .map((file) => (this.path ? file.slice(this.path.length + 1) : file))
    return { head, changed, needsRestart: needsRestart(changed) }
  }

  private head(): Promise<string> {
    return this.git(['rev-parse', 'HEAD'], this.options.dir)
  }

  /** `-c http.extraHeader=…` para un comando que sale a la red, si hay token. */
  private async auth(): Promise<string[]> {
    const token = await this.options.token?.()
    if (!token) return []
    const basic = Buffer.from(`x-access-token:${token}`).toString('base64')
    return ['-c', `http.extraHeader=Authorization: Basic ${basic}`]
  }

  private async clone(): Promise<void> {
    const { dir, ref } = this.options
    await this.git([
      ...(await this.auth()),
      'clone',
      '--filter=blob:none',
      '--no-checkout',
      '--branch',
      ref,
      remoteUrl(this.options.repo),
      dir,
    ])
    // Sólo la carpeta de la config: en un repo grande (un monorepo de infra) el resto no baja.
    if (this.path) await this.git(['sparse-checkout', 'set', this.path], dir)
    await this.git(['checkout', ref], dir)
  }

  private async pull(): Promise<void> {
    const { dir, ref } = this.options
    await this.git([...(await this.auth()), 'fetch', '--prune', 'origin', ref], dir)
    // La config es de sólo lectura acá: lo que diga la rama remota gana, sin merges.
    await this.git(['reset', '--hard', `origin/${ref}`], dir)
  }
}

/** La fuente de git del ambiente, o `undefined` si la config no viene de un repo. */
export function gitConfigFromEnv(
  env: Record<string, string | undefined>,
  home: string,
): Omit<GitConfigSourceOptions, 'token' | 'git'> | undefined {
  const repo = env.IA_FLOW_CONFIG_REPO?.trim()
  if (!repo) return undefined
  return {
    repo,
    path: env.IA_FLOW_CONFIG_PATH?.trim() ?? '',
    ref: env.IA_FLOW_CONFIG_REF?.trim() || 'main',
    dir: join(home, 'config-src'),
  }
}

/** Cada cuánto se vuelve a traer la config (`IA_FLOW_CONFIG_SYNC_SECONDS`, default 60). */
export function syncEveryMs(env: Record<string, string | undefined>): number {
  const seconds = Number(env.IA_FLOW_CONFIG_SYNC_SECONDS)
  return Number.isFinite(seconds) && seconds >= 10 ? seconds * 1000 : 60_000
}

/**
 * Trae la config cada `everyMs`. Un cambio en caliente sólo se anota (el runner lo recarga solo);
 * uno que pide reiniciar llama a `onRestart`. Un fallo de red no corta nada: se reintenta en el
 * próximo ciclo con la config que ya hay.
 */
export function watchGitConfig(
  source: Pick<GitConfigSource, 'sync' | 'describe'>,
  options: {
    everyMs: number
    log: (line: string) => void
    onRestart: (sync: ConfigSync) => void
  },
): () => void {
  let running = false
  const timer = setInterval(async () => {
    if (running) return
    running = true
    try {
      const sync = await source.sync()
      if (!sync.changed.length) return
      options.log(
        `config: ${source.describe()} en ${sync.head.slice(0, 7)} — cambió ${sync.changed.join(', ')}`,
      )
      if (sync.needsRestart) options.onRestart(sync)
    } catch (err) {
      options.log(`config: no se pudo traer ${source.describe()}: ${(err as Error).message}`)
    } finally {
      running = false
    }
  }, options.everyMs)
  timer.unref?.()
  return () => clearInterval(timer)
}

/** La config del repo del ambiente, clonada al día, o `undefined` si no viene de un repo. */
export async function openGitConfig(
  env: Record<string, string | undefined>,
  home: string,
  token: () => Promise<string | undefined>,
): Promise<GitConfigSource | undefined> {
  const options = gitConfigFromEnv(env, home)
  if (!options) return undefined
  const source = new GitConfigSource({ ...options, token })
  const head = await source.ensure()
  console.log(`→ config: ${source.describe()} en ${head.slice(0, 7)}`)
  return source
}

/**
 * Vigila la config mientras el runner sirve. Un cambio que no se relee en caliente, con
 * `IA_FLOW_CONFIG_RESTART=1`, hace salir limpio al proceso para que su supervisor lo levante con la
 * config nueva; sin eso, se avisa.
 */
export function watchConfig(
  source: GitConfigSource,
  env: Record<string, string | undefined>,
  log: (line: string) => void,
): () => void {
  return watchGitConfig(source, {
    everyMs: syncEveryMs(env),
    log,
    onRestart: () => {
      if (env.IA_FLOW_CONFIG_RESTART !== '1') {
        log('config: el cambio pide reiniciar el runner (IA_FLOW_CONFIG_RESTART=1 lo hace solo)')
        return
      }
      log('config: el cambio pide reiniciar — saliendo para levantar con la config nueva')
      process.kill(process.pid, 'SIGTERM')
    },
  })
}
