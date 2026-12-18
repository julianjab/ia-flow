// WorkspaceManager — standalone git worktree lifecycle + scope resolution.
//
// Port de `@ia-flow/workspace` (ia-flow, `packages/workspace/src/WorkspaceManager.ts`). Lo que
// cambia respecto del original, y nada más:
//   • El logger se inyecta por instancia (`opts.log`) en vez del factory global.
//   • `syncBranchWithRemote`: al reusar, adelanta la branch de la task a `origin/<branch>` —
//     ia-flow sólo la adelanta contra la base, porque ahí el único que escribe la branch es el
//     propio engine; acá un PR puede venir de otra máquina o de un humano.
//   • `cloneUrl`: de dónde clonar (default GitHub) — los tests apuntan a un repo local.
//   • `getOrCreateLaneWorktree`: un worktree `--detach` por carril de un grupo `parallel`
//     (`<worktree>--<carril>`), que `#doRemove` borra con el de la task.
//   • Defaults de identidad de ia-tools.
//   • `node_modules`: un worktree de un repo Node que nace sin él lo copia de la semilla del repo
//     o de otro checkout con el mismo lockfile, y al borrarse deja el suyo como semilla
//     (`nodeDeps.ts`). El estado viaja en `dependencies` del resultado.
//   • `publishBranch`: publica en `origin/<branch>` los commits locales que el agente no pudo
//     pushear, con la credencial del manager (`publish.ts`).
//   • `githubToken` por repo: cada operación de red pide el token con el repo de la operación
//     (`repoCredentials.ts`), para un runner que tiene una credencial por instalación de una App.
//
// Responsibilities:
//   • Own the mapping "task ↔ worktree" for a single repo (multi-repo tasks are rejected).
//   • Create / reuse / remove worktrees rooted at
//         <base>/<repo_name>/.worktrees/<name>/         branch: task/<taskId>
//     from the repo's resolved base branch (`origin/HEAD`). El `<name>` es
//     legible (`task-<issue>`) y lo decide `layout.ts` — la MISMA convención
//     que usan todos los provisioners, no una privada de esta clase.
//   • Read-only copies without a task (`createSnapshot`): a detached worktree of
//     the default branch under <worktreeBase>/snapshots/<id> — only here, not in ia-flow.
//     `sweepSnapshots` drops the ones a previous process left behind (and prunes their clone).
//   • Handle reuse safely: autosalvage dirty state, fast-forward when possible,
//     warn (never rebase automatically) on real divergence.
//   • Compute { readPaths, writePaths } scopes given a task + agent capability.
//   • Serialize concurrent git ops per-repo (`.git/index.lock`) and per-task
//     (resolve → run → release cycle can only have one owner at a time).
//
// Design notes:
//   • ShellRunner is injected so tests can drive git output without touching disk.
//   • Class has zero dependencies on DB / providers / container — instantiable
//     in unit tests without booting the app.
//   • `.claude/**` configuration files live in-tree and are versioned in the
//     repo, so a plain `git worktree add` from the base branch places them inside
//     the worktree automatically. No extra copy step is needed.
//   • `IA_FLOW_CONFIG_DIR` is not hard-coded — this class never touches the
//     ia-flow config dir; the worktree base is `/tmp/ia-flow` by default and
//     is overridable via the constructor.

import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { hostname } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import {
  branchNameFor,
  DEFAULT_WORKTREE_BASE,
  FALLBACK_BASE_BRANCH,
  legacyWorktreePathFor,
  PROTECTED_BRANCHES,
  type WorktreeNameSource,
  worktreeNameFor,
  worktreePathFor,
} from './layout.js'
import { noopLogger, type WorkspaceLogger } from './logger.js'
import { type DependencyStatus, NodeDependencies } from './nodeDeps.js'
import { commitWip, type PublishResult, publishBranch } from './publish.js'
import { type GithubTokenOption, RepoCredentials } from './repoCredentials.js'
import type { ShellRunner } from './shell.js'

/**
 * Path canónico: sin symlinks y absoluto.
 *
 * git reporta los paths de `worktree list` YA resueltos. En macOS `/tmp` es un
 * symlink a `/private/tmp`, así que el worktree que nosotros llamamos
 * `/tmp/ia-flow/<repo>/.worktrees/task-N` git lo lista como
 * `/private/tmp/ia-flow/<repo>/.worktrees/task-N`. Comparando strings crudos el
 * mismo directorio se veía como "otro", y el run fallaba pidiendo borrar a mano
 * un worktree que era el suyo.
 *
 * `realpathSync` sólo funciona sobre lo que existe, así que se resuelve el
 * ancestro más profundo que sí está en disco y se le vuelve a pegar el resto:
 * un worktree que todavía no se creó también compara bien contra su gemelo.
 */
function canonicalPath(path: string): string {
  let head = resolve(path)
  const tail: string[] = []
  for (;;) {
    try {
      return tail.length === 0 ? realpathSync(head) : join(realpathSync(head), ...tail)
    } catch {
      const parent = dirname(head)
      if (parent === head) return resolve(path) // llegamos a la raíz sin suerte
      tail.unshift(basename(head))
      head = parent
    }
  }
}

/** ¿`a` y `b` nombran el MISMO directorio? Ver `canonicalPath`. */
/** El id de una copia de `createSnapshot`: un segmento de path, sin `..` ni separadores. */
const SNAPSHOT_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,80}$/

function samePath(a: string, b: string): boolean {
  return a === b || canonicalPath(a) === canonicalPath(b)
}

// ─── Public shapes ──────────────────────────────────────────────────────

/** Minimal shape the manager needs from a task — decoupled from shared schemas. */
export interface WorkspaceTask extends WorktreeNameSource {
  repos: string[]
}

export interface ResolvedScopes {
  readPaths: string[]
  writePaths: string[]
}

/** Lo que devuelve armar un worktree: dónde, en qué branch y cómo quedaron sus dependencias. */
export interface PreparedWorktree {
  path: string
  branch: string
  /** El `node_modules` del worktree (ver `nodeDeps.ts`). */
  dependencies: DependencyStatus
}

export interface GetOrCreateOptions {
  /** Message-only: used to tag the autosalvage commit on reuse. */
  prevRunId?: string
  /**
   * La corrida (el id de su ejecución) que va a usar el worktree. Queda anotada junto al worktree
   * — en memoria y en su directorio de admin de git, así sobrevive a un reinicio del runner — y
   * es la que nombra el autosalvage de la próxima vez que se reuse con cambios sin commitear.
   */
  runId?: string
  /**
   * Nombre explícito de la branch git a usar. Si viene, gana sobre el default
   * `task/<taskId>`. Fuente típica: `task.branch` (linked branch de GitHub).
   */
  branch?: string
}

export interface ResolveScopesContext {
  repoBasePath: string
  /** Whether the on-disk worktree currently exists for this task. */
  worktreeExists: boolean
  /** Absolute path to the worktree (required when it exists / will be created). */
  worktreePath?: string
}

// ─── Constants ──────────────────────────────────────────────────────────

/**
 * Otros runs vivos sobre la MISMA task, excluyendo el propio.
 *
 * El lock por task de esta clase es in-memory: muere con el proceso. Un
 * reinicio del daemon deja pasar un segundo dispatch sobre una task que ya
 * tenía una sesión terminal trabajando, y el cleanup de ese segundo run
 * borraba el worktree de abajo de los pies del primero. La evidencia de
 * "hay alguien más adentro" vive fuera de este paquete (el registry de runs
 * en vuelo y `execution_logs`), así que entra por acá inyectada desde el
 * composition root.
 *
 * Devuelve los `runId` de los otros runs vivos — no un booleano — porque el
 * log del skip tiene que decir QUIÉN está usando el worktree para que el
 * operador pueda ir a mirarlo. Lista vacía = nadie más.
 */
export type LiveRunsProbe = (taskId: string, excludeRunId?: string) => string[] | Promise<string[]>

/** Minimal shape `ensureLocalClone` needs from a repo row. */
export interface CloneableRepo {
  name: string
  githubOwner?: string
  githubRepo?: string
}

/**
 * `acquireTask` chocó contra el mutex: ya hay un run vivo sobre esta task.
 *
 * Clase propia (no un `Error` genérico) para que un caller que sepa qué
 * hacer con ESTE caso en particular —`TaskDispatcher`, ver su comentario—
 * pueda distinguirlo con `instanceof` en vez de parsear el mensaje.
 */
export class TaskLockedError extends Error {
  override name = 'TaskLockedError'
  constructor(readonly taskId: string) {
    super(`task ${taskId} ya está corriendo`)
  }
}

// ─── WorkspaceManager ───────────────────────────────────────────────────

export class WorkspaceManager {
  readonly #shell: ShellRunner
  readonly #base: string
  /** Hard mutex per taskId — second concurrent attempt throws. */
  readonly #taskLocks = new Map<string, Promise<unknown>>()
  /** Release handles for the taskLocks map — split so `acquireTask` /
   *  `releaseTask` can be used symmetrically from the orchestrator (which
   *  needs to hold the lock across an entire agent chain, not around a
   *  single callback). `withTaskLock` still works and is layered on top. */
  readonly #taskLockReleases = new Map<string, () => void>()
  /** repoBasePath associated with each active task, so tools invoked mid-run
   *  (e.g. `reset_worktree`) can find the source repo without threading it
   *  through the `ToolContext`. Populated on `acquireTask` / `setTaskRepoPath`
   *  and cleared on `releaseTask`. */
  readonly #taskRepoPaths = new Map<string, string>()
  /** Task shape registrada en `acquireTask`, para que un caller que sólo
   *  tiene el id (`resetWorktree`) resuelva el mismo nombre de worktree. */
  readonly #taskSources = new Map<string, WorktreeNameSource>()
  /** FIFO queue per repoBasePath — serializes git ops on the same source repo. */
  readonly #repoLocks = new Map<string, Promise<unknown>>()
  /** Last-known runId per task — used to tag autosalvage commits on reuse. */
  readonly #lastRunIds = new Map<string, string>()
  /** Persistent base for `ensureLocalClone`. Distinct from `#base` (worktrees,
   *  ephemeral) — undefined unless the caller opts in, so tests that never
   *  clone don't need to configure it. */
  readonly #reposBase: string | undefined
  /**
   * Resuelve la credencial de git para cada invocación, con el repo de la
   * operación (`repoCredentials.ts`). Sin token = public-only.
   *
   * Se pide en cada comando y no una vez: un installation token de GitHub App
   * vive una hora y este manager vive lo que vive el proceso. Capturar el
   * valor en el constructor funcionaba con un PAT y rompe en silencio (403 al
   * pushear, a mitad de un run) con cualquier credencial rotativa.
   */
  readonly #credentials: RepoCredentials
  readonly #gitAuthorName: string
  readonly #gitAuthorEmail: string
  /** Path a una SSH private key sin passphrase. Ver `#configureSigning`. */
  readonly #gitSigningKeyPath: string | undefined
  /** Cuando true (default), la limpieza borra también la branch remota si no
   *  aporta nada sobre la base. Kill-switch en el composition root. */
  readonly #deleteEmptyBranches: boolean
  /** Ver `hasLocalClone`. Inyectable para tests. */
  readonly #exists: (path: string) => boolean
  /** Ver `LiveRunsProbe`. Sin inyectar, el co-uso no se chequea y la limpieza
   *  se comporta como antes de existir este guard. */
  readonly #otherLiveRunsOnTask: LiveRunsProbe | undefined
  readonly #log: WorkspaceLogger
  readonly #deps: NodeDependencies
  /** Ver `opts.syncBranchWithRemote`. */
  readonly #syncBranchWithRemote: boolean
  /** Ver `opts.cloneUrl`. */
  readonly #cloneUrl: (repo: Required<Pick<CloneableRepo, 'githubOwner' | 'githubRepo'>>) => string

  constructor(
    shell: ShellRunner,
    opts: {
      worktreeBase?: string
      reposBase?: string
      /**
       * Un string fijo (PAT, tests) o un resolver que renueva por su cuenta y recibe el repo de
       * cada operación (`(repo?) => token`; uno sin argumentos sigue valiendo). Ver
       * `repoCredentials.ts`.
       */
      githubToken?: GithubTokenOption
      gitAuthorName?: string
      gitAuthorEmail?: string
      /**
       * Path a una SSH private key sin passphrase, montada en disco. Cuando
       * está seteado, los commits del clone (agente + autosalvage) se firman
       * con `git commit -S` vía `gpg.format=ssh`. Sin esto, git nunca firma —
       * es lo que produce el bloqueo de GitHub "Commits must have verified
       * signatures" en repos con esa regla.
       */
      gitSigningKeyPath?: string
      deleteEmptyBranches?: boolean
      /**
       * Existencia en disco. Inyectable por la misma razón que `ShellRunner`:
       * los tests describen qué hay en el filesystem sin tocarlo.
       */
      exists?: (path: string) => boolean
      /**
       * Quién más está trabajando en la task. Ver `LiveRunsProbe` y el guard
       * de co-uso en `cleanupTerminalWorktree`.
       */
      otherLiveRunsOnTask?: LiveRunsProbe
      /** A dónde van los logs del manager. Default: ninguno. */
      log?: WorkspaceLogger
      /**
       * Al REUSAR un worktree, adelantar la branch de la task a `origin/<branch>` cuando el remoto
       * está por delante (fast-forward puro; con divergencia no toca nada). Default `false`, que
       * es el comportamiento de ia-flow. Hace falta cuando otro —una máquina, un humano— pushea
       * a la branch entre corridas: sin esto un reviewer revisaría el commit viejo.
       */
      syncBranchWithRemote?: boolean
      /** URL de clone de un repo. Default `https://github.com/<owner>/<repo>.git`. */
      cloneUrl?: (repo: Required<Pick<CloneableRepo, 'githubOwner' | 'githubRepo'>>) => string
    } = {},
  ) {
    this.#shell = shell
    this.#base = opts.worktreeBase ?? DEFAULT_WORKTREE_BASE
    this.#reposBase = opts.reposBase
    this.#credentials = new RepoCredentials(shell, opts.githubToken)
    this.#gitAuthorName = opts.gitAuthorName ?? 'ia-tools-bot'
    this.#gitAuthorEmail = opts.gitAuthorEmail ?? 'bot@ia-tools.local'
    this.#gitSigningKeyPath = opts.gitSigningKeyPath
    this.#deleteEmptyBranches = opts.deleteEmptyBranches ?? true
    this.#exists = opts.exists ?? existsSync
    this.#otherLiveRunsOnTask = opts.otherLiveRunsOnTask
    this.#log = opts.log ?? noopLogger
    this.#deps = new NodeDependencies(shell)
    this.#syncBranchWithRemote = opts.syncBranchWithRemote ?? false
    this.#cloneUrl =
      opts.cloneUrl ?? ((repo) => `https://github.com/${repo.githubOwner}/${repo.githubRepo}.git`)
  }

  /**
   * ¿Hay un clone utilizable en `path`, **en este disco**?
   *
   * Existe porque un `WorkspaceRequest` puede traer el `path` de OTRA máquina:
   * el daemon que despacha copia el que conoce (su `repos.path`) y ese valor
   * viaja al agent-host remoto, donde típicamente no existe. Un provisioner que
   * lo acepta a ciegas devuelve un `cwd` fantasma y la sesión termina corriendo
   * en el directorio equivocado, en silencio.
   *
   * Mismo criterio que `#doEnsureLocalClone` (`.git` presente, sea archivo de
   * worktree o directorio de repo): un directorio vacío no es un clone.
   */
  hasLocalClone(path: string | undefined): path is string {
    return !!path && this.#exists(join(path, '.git'))
  }

  // ── Public API ────────────────────────────────────────────────────────

  /**
   * Absolute worktree path this manager will use for a task/repo pair.
   *
   * Acepta el objeto task (no sólo el id) porque el nombre del directorio es
   * legible (`task-<issue>`) y eso necesita `issueNumber`/`title`. Un string
   * suelto se acepta para los callers que sólo tienen el id, y cae al nombre
   * derivado del id — el mismo que produce `worktreeNameFor({ id })`.
   *
   * **Compat:** si en disco ya existe el worktree con el nombre legacy (el
   * taskId crudo, como los nombraba esta clase antes de unificar la
   * convención), gana ese path. Sin esto, una task en vuelo al momento del
   * deploy dejaría su worktree —con trabajo sin commitear— huérfano y
   * empezaría uno nuevo al lado.
   */
  worktreePath(task: WorktreeNameSource | string, repoBasePath: string): string {
    const source = typeof task === 'string' ? { id: task } : task
    const legacy = legacyWorktreePathFor(repoBasePath, source.id, this.#base)
    if (existsSync(legacy)) return legacy
    return worktreePathFor(repoBasePath, worktreeNameFor(source), this.#base)
  }

  /**
   * Acquires the per-task hard mutex. Throws immediately with
   *   `task <id> ya está corriendo`
   * if the lock is already held. Optionally records the `repoBasePath` so
   * mid-run tools (e.g. `reset_worktree`) can resolve the source repo
   * without extra plumbing through the `ToolContext`.
   *
   * Must be paired with `releaseTask(taskId)` — typically in a `finally`.
   */
  acquireTask(task: WorktreeNameSource | string, repoBasePath?: string): void {
    const source = typeof task === 'string' ? { id: task } : task
    const taskId = source.id
    if (this.#taskLocks.has(taskId)) {
      throw new TaskLockedError(taskId)
    }
    // Sólo se guarda cuando el caller pasó la task entera: es lo que le
    // permite a `resetWorktree` (que sólo recibe un id, ver
    // `WorkspaceManagerPort` en @ia-flow/tools) reconstruir el MISMO nombre
    // de directorio en vez de inventar uno paralelo.
    if (typeof task !== 'string') this.#taskSources.set(taskId, task)
    let release: () => void = () => {}
    const held = new Promise<void>((r) => {
      release = r
    })
    this.#taskLocks.set(taskId, held)
    this.#taskLockReleases.set(taskId, release)
    if (repoBasePath) this.#taskRepoPaths.set(taskId, repoBasePath)
  }

  /** Records/updates the repoBasePath associated with an in-flight task.
   *  Safe to call even without an active lock (used by dispatch paths that
   *  set the mapping before acquiring). */
  setTaskRepoPath(taskId: string, repoBasePath: string): void {
    this.#taskRepoPaths.set(taskId, repoBasePath)
  }

  /** Releases the lock acquired by `acquireTask`. Idempotent — calling on an
   *  unlocked task is a no-op. Also clears the recorded repoBasePath. */
  releaseTask(taskId: string): void {
    const release = this.#taskLockReleases.get(taskId)
    this.#taskLockReleases.delete(taskId)
    this.#taskLocks.delete(taskId)
    this.#taskRepoPaths.delete(taskId)
    this.#taskSources.delete(taskId)
    try {
      release?.()
    } catch {
      // Never propagate — this runs from the orchestrator's finally and
      // must not shadow the original error.
    }
  }

  /** Returns the repoBasePath registered for an in-flight task, or undefined. */
  taskRepoPath(taskId: string): string | undefined {
    return this.#taskRepoPaths.get(taskId)
  }

  /**
   * Serializes the full `resolveScopes → run → release` cycle on a taskId.
   * A second concurrent call for the same task fails immediately with
   *   `task <id> ya está corriendo`.
   * The agent execution itself is *not* serialized per-repo — only the wrapper.
   *
   * Sugar over `acquireTask` / `releaseTask` for callers that can express the
   * critical section as a single async callback.
   */
  async withTaskLock<T>(taskId: string, fn: () => Promise<T>): Promise<T> {
    this.acquireTask(taskId)
    try {
      return await fn()
    } finally {
      this.releaseTask(taskId)
    }
  }

  /** Records the runId of the last dispatch — consumed by autosalvage messages. */
  recordRunId(taskId: string, runId: string): void {
    this.#lastRunIds.set(taskId, runId)
  }

  /**
   * Cheap on-disk existence check for the worktree directory. Callers that
   * need the authoritative git-tracked answer should use `getOrCreateWorktree`
   * (which reads `git worktree list --porcelain`), but for scope resolution
   * this is enough — the worktree dir is created by us and we own its
   * lifecycle end-to-end.
   */
  worktreeExistsOnDisk(task: WorktreeNameSource | string, repoBasePath: string): boolean {
    return existsSync(this.worktreePath(task, repoBasePath))
  }

  /**
   * Creates or reuses the worktree for `<taskId>` under `<repoBasePath>`.
   * Always fetches `origin` first. Serialized per-repo. Returns the branch
   * actually used alongside the path — WorkspaceManager is the only place
   * that decides the branch name (`branchNameFor`), so callers that want to
   * reflect it back on the `Task` (see `provisioners.ts`) don't have to
   * recompute it themselves.
   */
  async getOrCreateWorktree(
    task: WorktreeNameSource | string,
    repoBasePath: string,
    opts: GetOrCreateOptions = {},
  ): Promise<PreparedWorktree> {
    const source = typeof task === 'string' ? { id: task } : task
    const { path, branch } = await this.#withRepoLock(repoBasePath, () =>
      this.#doGetOrCreate(source, repoBasePath, opts),
    )
    // Fuera del lock del repo: copiar un node_modules tarda, y no es git.
    return {
      path,
      branch,
      dependencies: await this.#ensureDependencies(path, repoBasePath, source.id),
    }
  }

  /**
   * El worktree de un CARRIL: un miembro de un grupo `parallel` (ej. el reviewer y el e2e, a la
   * vez sobre la misma task). Compartir el de la task los haría pisarse — `yarn install` a la vez,
   * artefactos, puertos —, así que cada carril tiene el suyo: `<worktree de la task>--<carril>`.
   *
   * Primero asegura el de la task (la branch creada, y el `fetch` hecho), y después crea o
   * refresca el del carril en `--detach`: git no deja la misma branch en dos worktrees. Por eso
   * es de LECTURA — sirve para verificar, no para commitear y pushear —, y por eso se para en lo
   * PUBLICADO (`origin/<branch>`, el HEAD del PR) cuando existe, no en la branch local: la local
   * puede haber quedado atrás con commits que el remoto no tiene (los que el agente publicó con
   * otro SHA, p. ej. por el MCP), y entonces no se sincroniza — el reviewer de
   * tienda-web#4470 arrancó en `ed4600c` con el PR en `9fc2c55`. Sin branch remota
   * (nada publicado todavía) usa la local. Al
   * refrescarlo se descartan los cambios trackeados (`checkout --force`), pero no lo ignorado: un
   * `node_modules` sobrevive entre rondas.
   */
  async getOrCreateLaneWorktree(
    task: WorktreeNameSource | string,
    repoBasePath: string,
    lane: string,
    opts: GetOrCreateOptions = {},
  ): Promise<PreparedWorktree> {
    const source = typeof task === 'string' ? { id: task } : task
    // El de la task sin sus dependencias: quien corre es el carril, y copiarlas dos veces es plata.
    const { branch } = await this.#withRepoLock(repoBasePath, () =>
      this.#doGetOrCreate(source, repoBasePath, opts),
    )
    const { path } = await this.#withRepoLock(repoBasePath, () =>
      this.#doLaneWorktree(source, repoBasePath, lane, branch),
    )
    return {
      path,
      branch,
      dependencies: await this.#ensureDependencies(path, repoBasePath, source.id),
    }
  }

  /**
   * Antes de borrar un worktree: su `node_modules` queda como semilla del repo para ese lockfile,
   * si todavía no hay una (ver `nodeDeps.ts`). Best-effort: nunca tira. Lo llama quien borra
   * worktrees por su cuenta (`HostWorktrees`); `removeWorktree` ya lo hace.
   */
  harvestDependencies(worktree: string, repoBasePath: string): void {
    try {
      const seed = this.#deps.harvest(worktree, repoBasePath)
      if (seed) this.#log.info({ worktree, seed }, 'node_modules guardado como semilla')
    } catch (err) {
      this.#log.warn({ worktree, err: String(err) }, 'node_modules: no se pudo guardar la semilla')
    }
  }

  /** `<worktree de la task>--<carril>`. */
  laneWorktreePath(task: WorktreeNameSource | string, repoBasePath: string, lane: string): string {
    return `${this.worktreePath(task, repoBasePath)}--${lane.replace(/[^A-Za-z0-9._-]/g, '-')}`
  }

  /**
   * Clones `repo` into a deterministic, persistent location
   * (`<reposBase>/<githubOwner>/<githubRepo>`) if it isn't there yet, and
   * returns the local path. Idempotent — a second call against an already
   * cloned repo is a cheap existence check, no network I/O. Serialized per
   * destination so two tasks racing on the same never-cloned repo don't
   * clone twice.
   *
   * Sets the repo's local git identity (`user.name`/`user.email`) right
   * after cloning — worktrees inherit it from the shared `.git` config, so
   * this is the only place that needs to set it. Without this, the first
   * commit in a container with no global git config fails with "Author
   * identity unknown".
   */
  async ensureLocalClone(repo: CloneableRepo): Promise<string> {
    if (!this.#reposBase) {
      throw new Error(
        `ensureLocalClone: no reposBase configured (repo ${repo.name} has no local path and can't be cloned)`,
      )
    }
    if (!repo.githubOwner || !repo.githubRepo) {
      throw new Error(
        `ensureLocalClone: repo ${repo.name} has no githubOwner/githubRepo — nothing to clone from`,
      )
    }
    const dest = join(this.#reposBase, repo.githubOwner, repo.githubRepo)
    return this.#withRepoLock(dest, () => this.#doEnsureLocalClone(dest, repo))
  }

  /**
   * Consolidates the terminal-worktree auto-cleanup that the orchestrator
   * used to drive by hand: resolve the worktree path, remove it when safe,
   * warn (and leave it for manual rescue) otherwise. `isWorktreeSafeToRemove`
   * failures are treated as "not safe". No on-disk existence check — mirrors
   * the pre-extraction behaviour, which called `isWorktreeSafeToRemove`
   * unconditionally and let its own best-effort git failure handling decide.
   */
  async cleanupTerminalWorktree(
    task: WorktreeNameSource | string,
    repoBasePath: string,
    branch: string,
    /**
     * Path real del worktree, cuando el caller ya lo tiene resuelto (se lo
     * devolvió `getOrCreateWorktree`). Opcional: desde que la convención de
     * nombres es única (`layout.ts`), derivarlo de la task da el mismo
     * resultado.
     */
    explicitPath?: string,
    /**
     * Run que está soltando el worktree. Se excluye del chequeo de co-uso:
     * su propia entrada sigue viva (en el registry y en `execution_logs`)
     * mientras corre este cleanup, así que sin excluirlo nadie limpiaría
     * nunca nada.
     */
    ownRunId?: string,
  ): Promise<void> {
    const taskId = typeof task === 'string' ? task : task.id
    const wtPath = explicitPath ?? this.worktreePath(task, repoBasePath)
    const safe = await this.isWorktreeSafeToRemove(wtPath, branch).catch(() => false)
    if (!safe) {
      this.#log.warn(
        { taskId, worktreePath: wtPath, branch },
        'Terminal worktree has uncommitted or unpushed work — skipping auto-remove (worktree left for manual rescue)',
      )
      return
    }
    // Segundo guard, en serie con el anterior: el worktree puede estar limpio
    // y aun así tener a otro agente adentro. Ver `LiveRunsProbe`.
    const otherRunIds = await this.#otherLiveRuns(taskId, ownRunId)
    if (otherRunIds.length > 0) {
      this.#log.warn(
        { taskId, worktreePath: wtPath, branch, otherRunId: otherRunIds[0], otherRunIds },
        'Another live run is still using this terminal worktree — skipping auto-remove',
      )
      return
    }
    // Decidido ANTES de borrar el worktree: el chequeo corre dentro de él
    // (necesita `origin/<branch>` y `origin/<base>` resueltos con el fetch
    // del propio worktree). Después de `git worktree remove` el path ya no
    // existe y el chequeo sería imposible.
    const remoteIsEmpty = this.#deleteEmptyBranches
      ? await this.isBranchEmptyVsBase(wtPath, branch).catch(() => false)
      : false

    this.#log.info(
      { taskId, worktreePath: wtPath, branch },
      'Auto-removing clean terminal worktree',
    )
    await this.removeWorktree(task, repoBasePath, branch, wtPath).catch((err: unknown) => {
      this.#log.warn(
        { taskId, worktreePath: wtPath, err: err instanceof Error ? err.message : String(err) },
        'Auto-remove worktree failed — worktree stays on disk',
      )
    })

    if (remoteIsEmpty) {
      await this.deleteRemoteBranch(repoBasePath, branch)
    }
  }

  /**
   * Los otros runs vivos según el puerto inyectado. **Fail-open**: sin puerto,
   * o si el puerto falla, se reporta "nadie más" y la limpieza sigue como
   * antes de que este guard existiera. Un puerto roto que frenara toda
   * limpieza dejaría worktrees huérfanos para siempre; el fallo se loguea en
   * `debug` porque no es un evento del operador, es ruido de infraestructura.
   */
  async #otherLiveRuns(taskId: string, ownRunId?: string): Promise<string[]> {
    if (!this.#otherLiveRunsOnTask) return []
    try {
      return (await this.#otherLiveRunsOnTask(taskId, ownRunId)) ?? []
    } catch (err: unknown) {
      this.#log.debug(
        { taskId, err: err instanceof Error ? err.message : String(err) },
        'Co-use probe failed — proceeding with auto-remove',
      )
      return []
    }
  }

  /**
   * True sólo si la branch remota `origin/<branch>` existe y **no aporta nada**
   * sobre la base (`origin/HEAD`, típicamente `origin/main`):
   *
   *   a) cero commits por delante de la base (`rev-list --count base..branch`), o
   *   b) el árbol es idéntico al de la base (`git diff --quiet base branch`) —
   *      cubre ramas con commits que no cambian nada, como el autosalvage
   *      `--allow-empty` de `#doGetOrCreate`.
   *
   * Guardas: nunca considera vacía la base misma ni `main/master/develop`, y
   * cualquier fallo de git devuelve false (no borrar ante la duda).
   *
   * **Fail-closed sobre refs rancias.** El conteo se hace contra la ref local
   * `origin/<branch>`, así que un fetch fallido (red, token vencido, rate
   * limit) la dejaría vieja y una rama que alguien pushó desde otra máquina
   * parecería vacía → la borraríamos con trabajo adentro. Por eso: el fetch
   * debe tener éxito, y el SHA que reporta `ls-remote` (que sí va al remoto)
   * debe coincidir con el de la ref local. Si no coinciden, no borramos.
   */
  async isBranchEmptyVsBase(worktreePath: string, branch: string): Promise<boolean> {
    if (PROTECTED_BRANCHES.has(branch)) return false

    const base = await this.#resolveBaseBranch(worktreePath)
    if (branch === base) return false

    // Fail-closed: sin fetch exitoso no confiamos en las refs locales.
    const fetched = await this.#gitFetch(worktreePath).then(
      () => true,
      () => false,
    )
    if (!fetched) return false

    // ¿Existe la branch en el remoto? Si no, no hay nada que borrar allá.
    const ls = await this.#shell.run(
      [
        'git',
        ...(await this.#credentials.argsAt(worktreePath)),
        'ls-remote',
        '--exit-code',
        'origin',
        `refs/heads/${branch}`,
      ],
      worktreePath,
    )
    if (ls.exitCode !== 0) return false

    // El SHA del remoto debe ser exactamente el que tenemos en `origin/<branch>`:
    // si divergen, nuestra copia está rancia y el conteo mentiría.
    const remoteSha = ls.stdout.trim().split(/\s+/)[0] ?? ''
    const localRef = await this.#shell.run(
      ['git', 'rev-parse', '--verify', '--quiet', `refs/remotes/origin/${branch}`],
      worktreePath,
    )
    if (localRef.exitCode !== 0) return false
    if (!remoteSha || remoteSha !== localRef.stdout.trim()) {
      this.#log.warn(
        { worktreePath, branch, remoteSha, localSha: localRef.stdout.trim() },
        'origin/<branch> está rancio respecto al remoto — no se evalúa el borrado',
      )
      return false
    }

    const ref = `origin/${branch}`
    const ahead = await this.#shell.run(
      ['git', 'rev-list', '--count', `origin/${base}..${ref}`],
      worktreePath,
    )
    if (ahead.exitCode !== 0) return false
    if (ahead.stdout.trim() === '0') return true

    // Tiene commits propios: sólo cuenta como vacía si no cambian el árbol.
    const diff = await this.#shell.run(
      ['git', 'diff', '--quiet', `origin/${base}`, ref],
      worktreePath,
    )
    return diff.exitCode === 0
  }

  /**
   * `git push origin --delete <branch>`, best-effort — un fallo (permisos,
   * branch protegida, red) queda en el log y no rompe la limpieza.
   */
  async deleteRemoteBranch(repoBasePath: string, branch: string): Promise<void> {
    this.#log.info({ repoBasePath, branch }, 'Deleting remote branch (no diff vs base)')
    const r = await this.#shell.run(
      [
        'git',
        ...(await this.#credentials.argsAt(repoBasePath)),
        'push',
        'origin',
        '--delete',
        branch,
      ],
      repoBasePath,
    )
    if (r.exitCode !== 0) {
      this.#log.warn(
        { repoBasePath, branch, stderr: r.stderr || r.stdout },
        'Remote branch delete failed — branch stays on origin',
      )
    }
  }

  /** Removes the worktree and deletes the task branch. Serialized per-repo.
   *  `explicitPath` gana sobre el path derivado del taskId (ver
   *  `cleanupTerminalWorktree`). */
  async removeWorktree(
    task: WorktreeNameSource | string,
    repoBasePath: string,
    branch?: string,
    explicitPath?: string,
  ): Promise<void> {
    const source = typeof task === 'string' ? { id: task } : task
    return this.#withRepoLock(repoBasePath, () =>
      this.#doRemove(source, repoBasePath, branch, explicitPath),
    )
  }

  /**
   * Una copia para LEER el repo sin task: un worktree desacoplado (`--detach`) de la rama por
   * defecto (`origin/HEAD`, recién traída) en `<worktreeBase>/snapshots/<id>`. No tiene branch
   * propia ni nada que publicar; quien la pide la suelta con `releaseSnapshot`. `id` es de quien
   * llama (letras, números, `-` y `_`), uno por copia.
   */
  async createSnapshot(repoBasePath: string, id: string): Promise<{ path: string; ref: string }> {
    if (!SNAPSHOT_ID.test(id)) throw new Error(`snapshot: id inválido "${id}"`)
    const path = join(this.#base, 'snapshots', id)
    return this.#withRepoLock(repoBasePath, async () => {
      if (existsSync(path)) throw new Error(`snapshot: ya existe "${path}"`)
      await this.#gitFetch(repoBasePath)
      const ref = `origin/${await this.#resolveBaseBranch(repoBasePath)}`
      // Sólo el dueño entra: la copia de un repo privado no la lee otro usuario de la máquina.
      mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
      chmodSync(dirname(path), 0o700)
      const r = await this.#shell.run(
        ['git', 'worktree', 'add', '--detach', path, ref],
        repoBasePath,
      )
      if (r.exitCode !== 0) {
        // Lo que haya dejado a medias (la carpeta, el registro en `worktrees/` del clone), fuera.
        rmSync(path, { recursive: true, force: true })
        await this.#shell.run(['git', 'worktree', 'prune'], repoBasePath)
        throw new Error(`snapshot de ${ref} en "${path}": ${(r.stderr || r.stdout).trim()}`)
      }
      // Quién la usa: `sweepSnapshots` de otro proceso no la toca mientras este siga vivo.
      mkdirSync(join(this.#base, 'snapshots', OWNERS), { recursive: true, mode: 0o700 })
      writeFileSync(
        ownerFile(this.#base, id),
        JSON.stringify({ pid: process.pid, host: hostname(), ns: pidNamespace(), at: Date.now() }),
      )
      this.#log.info({ worktree: path, ref }, 'snapshot worktree')
      return { path, ref }
    })
  }

  /** Suelta una copia de `createSnapshot`: el worktree y su carpeta. Una que ya no está no es error. */
  async releaseSnapshot(repoBasePath: string, path: string): Promise<void> {
    if (!samePath(dirname(path), join(this.#base, 'snapshots'))) {
      throw new Error(`snapshot: "${path}" no es una copia de snapshots/`)
    }
    await this.#withRepoLock(repoBasePath, async () => {
      await this.#shell.run(['git', 'worktree', 'remove', '--force', path], repoBasePath)
      await this.#shell.run(['git', 'worktree', 'prune'], repoBasePath)
      rmSync(path, { recursive: true, force: true })
      rmSync(ownerFile(this.#base, basename(path)), { force: true })
    })
  }

  /**
   * Las copias de `createSnapshot` que dejó un proceso que ya no está (un crash, un deploy a mitad
   * de una corrida): cada una, fuera, y `git worktree prune` en su clone, para que `.git/worktrees`
   * no acumule registros colgados. Otro proceso puede usar el mismo `snapshots/` (otra réplica, un
   * `--event` a mano): sólo se suelta una cuyo dueño es de esta máquina y ya no vive, o que tiene
   * más de `maxAgeMs` (24 h; una copia vive lo que un subagente, minutos). Devuelve cuántas soltó.
   */
  async sweepSnapshots(maxAgeMs = 24 * 60 * 60 * 1000): Promise<number> {
    const root = join(this.#base, 'snapshots')
    if (!existsSync(root)) return 0
    const clones = new Set<string>()
    let swept = 0
    for (const name of readdirSync(root)) {
      if (name === OWNERS) continue
      const path = join(root, name)
      if (!orphaned(ownerFile(this.#base, name), path, maxAgeMs)) continue
      const gitdir = existsSync(join(path, '.git'))
        ? /^gitdir:\s*(.+)$/m.exec(readFileSync(join(path, '.git'), 'utf8'))?.[1]?.trim()
        : undefined
      // <clone>/.git/worktrees/<nombre> → <clone>
      if (gitdir) clones.add(dirname(dirname(dirname(gitdir))))
      rmSync(path, { recursive: true, force: true })
      rmSync(ownerFile(this.#base, name), { force: true })
      swept++
    }
    for (const clone of clones) {
      if (!existsSync(join(clone, '.git'))) continue
      await this.#withRepoLock(clone, () => this.#shell.run(['git', 'worktree', 'prune'], clone))
    }
    if (swept > 0) this.#log.info({ swept }, 'snapshots huérfanos soltados')
    return swept
  }

  /** Publica en `origin/<branch>` los commits locales del worktree que el remoto no tiene, con la
   *  credencial del manager: sin force y nunca a una branch protegida (`publish.ts`). */
  async publishBranch(worktreePath: string, branch: string): Promise<PublishResult> {
    const auth = await this.#credentials.argsAt(worktreePath)
    return publishBranch(this.#shell, auth, worktreePath, branch)
  }

  /** Commitea lo sin commitear del worktree como trabajo a medias, para que `publishBranch` lo
   *  publique (`publish.ts`). Devuelve si commiteó. */
  async commitWip(worktreePath: string, branch: string, message: string): Promise<boolean> {
    return commitWip(this.#shell, worktreePath, branch, message)
  }

  /**
   * Returns true iff the worktree at `worktreePath` has no work that would
   * be lost on removal:
   *   1. No uncommitted changes (`git status --porcelain` is empty).
   *   2. No local commits ahead of `origin/<branch>`.
   *      Conservative rule: if the remote branch does not exist AND HEAD has
   *      commits beyond origin's HEAD (base), we treat that as unpushed work
   *      and refuse to remove.
   *
   * Best-effort: if any git command fails (detached HEAD, no remote, network
   * error) returns false so the caller skips removal rather than destroying
   * work silently.
   */
  async isWorktreeSafeToRemove(worktreePath: string, branch: string): Promise<boolean> {
    // 1. Uncommitted changes?
    const statusResult = await this.#shell.run(['git', 'status', '--porcelain'], worktreePath)
    if (statusResult.exitCode !== 0) return false
    if (statusResult.stdout.trim().length > 0) return false

    // 2. Local commits not pushed to origin/<branch>?
    // Check if remote branch exists (exit 0 = found, 2 = not found).
    const lsResult = await this.#shell.run(
      [
        'git',
        ...(await this.#credentials.argsAt(worktreePath)),
        'ls-remote',
        '--exit-code',
        'origin',
        `refs/heads/${branch}`,
      ],
      worktreePath,
    )
    if (lsResult.exitCode !== 0) {
      // Remote branch absent — check if HEAD is beyond origin/HEAD (base branch).
      const logResult = await this.#shell.run(
        ['git', 'log', '--oneline', 'origin/HEAD..HEAD'],
        worktreePath,
      )
      if (logResult.exitCode !== 0) return false
      return logResult.stdout.trim().length === 0
    }
    // Remote branch exists — check for commits ahead of it.
    const aheadResult = await this.#shell.run(
      ['git', 'log', '--oneline', `origin/${branch}..HEAD`],
      worktreePath,
    )
    if (aheadResult.exitCode !== 0) return false
    return aheadResult.stdout.trim().length === 0
  }

  /**
   * Nukes the current worktree + `task/<id>` branch and recreates a fresh
   * worktree from the repo's base branch. The previous branch's tip stays in the
   * local git reflog for a manual rescue (`git reflog show task/<id>`),
   * but is no longer reachable from any ref.
   *
   * `repoBasePath` is optional when the caller previously registered the
   * task via `acquireTask(taskId, repoBasePath)` — the manager then looks it
   * up from `#taskRepoPaths`. Throws otherwise.
   *
   * Serialized per-repo (both the remove and the recreate share the same
   * `#withRepoLock` scope so a concurrent `getOrCreate` can't interleave).
   */
  async resetWorktree(
    taskId: string,
    repoBasePath?: string,
    opts: { task?: WorktreeNameSource; branch?: string } = {},
  ): Promise<string> {
    const base = repoBasePath ?? this.#taskRepoPaths.get(taskId)
    if (!base) {
      throw new Error(
        `resetWorktree: no repo registered for task ${taskId} (pass repoBasePath explicitly or call acquireTask first)`,
      )
    }
    // La task registrada en `acquireTask` gana sobre el id pelado: es lo que
    // hace que el worktree recreado caiga en el MISMO directorio legible que
    // el que se acaba de borrar.
    // `opts.task`/`opts.branch`: el mismo directorio y la misma branch que la corrida usa (una
    // branch que no es `task/<id>`), sin depender de `acquireTask`.
    const source = opts.task ?? this.#taskSources.get(taskId) ?? { id: taskId }
    return this.#withRepoLock(base, async () => {
      this.#log.info({ taskId, repoBasePath: base, branch: opts.branch }, 'reset')
      await this.#doRemove(source, base, opts.branch)
      const { path } = await this.#doGetOrCreate(
        source,
        base,
        opts.branch ? { branch: opts.branch } : {},
      )
      return path
    })
  }

  /**
   * Pure logic (no git I/O): resolves `{ readPaths, writePaths }` from the
   * combination `worktreeExists × agent has write tools`.
   *
   * Enforces the one-repo contract — a workspace is always for exactly one
   * repo, so a `task.repos.length > 1` throws here, *before* any git
   * operation: it means the CALLER passed something that isn't this
   * workspace's repo set (the provisioners pass `[primaryRepo]`; the
   * task-level "badly refined" guard lives in agent-engine's
   * `resolveRunContext`, the only place that sees the task's real repos).
   *
   * Scope matrix:
   *   | worktree | canWrite | readPaths        | writePaths      |
   *   |    yes   |   yes    | [worktreePath]   | [worktreePath]  |
   *   |    yes   |   no     | [worktreePath]   | []              |
   *   |    no    |   yes    | [worktreePath*]  | [worktreePath*] |  (*caller creates it)
   *   |    no    |   no     | [repoBasePath]   | []              |
   */
  resolveScopes(task: WorkspaceTask, canWrite: boolean, ctx: ResolveScopesContext): ResolvedScopes {
    if (task.repos.length > 1) {
      throw new Error(
        `task ${task.id} llegó con ${task.repos.length} repos; un workspace es de UN repo — pasá sólo el primario (los provisioners ya lo hacen; el guard de task multi-repo vive en resolveRunContext)`,
      )
    }
    const { worktreeExists, repoBasePath } = ctx

    if (worktreeExists) {
      const wt = ctx.worktreePath ?? this.worktreePath(task, repoBasePath)
      return {
        readPaths: [wt],
        writePaths: canWrite ? [wt] : [],
      }
    }
    if (canWrite) {
      // Worktree doesn't exist yet, but the agent can write → caller will
      // create it before running the agent, so surface the eventual path.
      const wt = ctx.worktreePath ?? this.worktreePath(task, repoBasePath)
      return { readPaths: [wt], writePaths: [wt] }
    }
    // Read-only agent, no worktree needed — expose the base repo path.
    return { readPaths: [repoBasePath], writePaths: [] }
  }

  // ── Internals ─────────────────────────────────────────────────────────

  async #doGetOrCreate(
    task: WorktreeNameSource,
    repoBasePath: string,
    opts: GetOrCreateOptions,
  ): Promise<{ path: string; branch: string }> {
    const taskId = task.id
    const branch = branchNameFor(taskId, opts.branch)
    const worktree = this.worktreePath(task, repoBasePath)

    this.#log.info({ taskId, repoBasePath }, 'fetch')
    await this.#gitFetch(repoBasePath)

    // `git worktree list` sigue listando worktrees cuyo directorio ya no
    // está: si alguien borró el dir a mano, `worktree add` falla por path
    // ocupado y `cd` falla por path inexistente. `prune` desregistra
    // justamente esos, así que el `list` de abajo ya responde por disco.
    // Barato e idempotente.
    await this.#shell.run(['git', 'worktree', 'prune'], repoBasePath)

    let exists = await this.#worktreeExists(repoBasePath, worktree)
    if (exists) {
      exists = await this.#recycleStaleBranchWorktree(task, repoBasePath, worktree, branch)
    }

    if (!exists) {
      await this.#createFreshWorktree(task, repoBasePath, worktree, branch)
      this.#recordRun(taskId, worktree, opts.runId)
      return { path: worktree, branch }
    }

    const reused = await this.#reuseWorktree(taskId, worktree, branch, opts)
    this.#recordRun(taskId, worktree, opts.runId)
    return reused
  }

  /** Anota qué corrida usa el worktree (ver `GetOrCreateOptions.runId`). Best-effort: sin el
   *  archivo, el próximo autosalvage cae al registro en memoria. */
  #recordRun(taskId: string, worktree: string, runId: string | undefined): void {
    if (!runId) return
    this.#lastRunIds.set(taskId, runId)
    const marker = runMarkerPath(worktree)
    if (!marker) return
    try {
      writeFileSync(marker, `${runId}\n`)
    } catch (error) {
      this.#log.warn({ taskId, worktree, error: String(error) }, 'run marker write failed')
    }
  }

  /**
   * El worktree de esta task existe pero quedó en OTRA branch: pasa cuando
   * la linked branch del issue cambia entre runs (o venía del naming
   * legacy). git no reconcilia branches en un worktree existente, así que
   * hay que reciclarlo — pero sólo si no hay trabajo en riesgo. Con cambios
   * sin commitear o commits sin pushear, se falla con un mensaje accionable
   * en vez de destruirlos.
   *
   * Devuelve si el worktree SIGUE existiendo tras esta llamada (false cuando
   * se recicló).
   */
  async #recycleStaleBranchWorktree(
    task: WorktreeNameSource,
    repoBasePath: string,
    worktree: string,
    branch: string,
  ): Promise<boolean> {
    const taskId = task.id
    const current = await this.#branchOfWorktree(repoBasePath, worktree)
    if (!current || current === branch) return true

    const safe = await this.isWorktreeSafeToRemove(worktree, current).catch(() => false)
    if (!safe) {
      throw new Error(
        `El worktree "${worktree}" está en la branch "${current}" y esta task ahora usa ` +
          `"${branch}", pero tiene trabajo sin commitear o sin pushear. Rescatalo y después ` +
          `removelo: git -C "${repoBasePath}" worktree remove --force "${worktree}"`,
      )
    }
    this.#log.warn(
      { taskId, worktree, from: current, to: branch },
      'Worktree stale en otra branch y sin trabajo en riesgo — reciclando',
    )
    await this.#doRemove(task, repoBasePath, current, worktree)
    return false
  }

  /**
   * Crea el worktree cuando no hay uno existente para esta task, con los
   * guards que evitan pisar un directorio o una branch que ya están en uso
   * en otro lado.
   */
  async #createFreshWorktree(
    task: WorktreeNameSource,
    repoBasePath: string,
    worktree: string,
    branch: string,
  ): Promise<void> {
    const taskId = task.id
    // La branch ya está checkouteada en OTRO worktree (típicamente uno
    // legacy, nombrado con la convención anterior). git rechazaría el
    // `add`; el mensaje propio dice exactamente qué borrar.
    const owner = await this.#worktreeForBranch(repoBasePath, branch)
    if (owner && !samePath(owner, worktree)) {
      throw new Error(
        `La branch "${branch}" ya está checkouteada en el worktree "${owner}", ` +
          `distinto al que esta task usa ahora ("${worktree}"). ` +
          `Removelo para reciclarla: git -C "${repoBasePath}" worktree remove --force "${owner}"`,
      )
    }
    // Directorio ocupado pero NO registrado como worktree de ESTE repo:
    // resto de un clone anterior o de otro checkout.
    if (existsSync(worktree)) {
      throw new Error(
        `El directorio "${worktree}" existe pero no es un worktree de "${repoBasePath}". ` +
          `Revisalo y borralo para reciclarlo: rm -rf "${worktree}"`,
      )
    }
    this.#log.info({ taskId, worktree, branch }, 'create')
    await this.#createWorktree(repoBasePath, worktree, branch)
  }

  /** Reutiliza un worktree existente: autosalvage si hay cambios sucios,
   *  fast-forward contra la base real cuando es posible, o deja el árbol
   *  intacto ante divergencia real. */
  async #reuseWorktree(
    taskId: string,
    worktree: string,
    branch: string,
    opts: GetOrCreateOptions,
  ): Promise<{ path: string; branch: string }> {
    this.#log.info({ taskId, worktree, branch }, 'reuse')

    if (await this.#statusDirty(worktree)) {
      const prevRunId =
        opts.prevRunId ?? this.#lastRunIds.get(taskId) ?? readRunMarker(worktree) ?? 'unknown'
      this.#log.warn({ taskId, worktree, prevRunId }, 'autosalvage')
      await this.#commitAll(worktree, `WIP autosalvage from run ${prevRunId}`)
    }

    if (this.#syncBranchWithRemote) await this.#syncWithRemoteBranch(taskId, worktree, branch)

    // Contra la base REAL del repo (`origin/HEAD`), no contra `origin/main`
    // hardcodeado: en un repo con `master` el merge-base fallaba y toda
    // reutilización se reportaba como divergencia.
    const base = await this.#resolveBaseBranch(worktree)
    if (await this.#isFastForwardable(worktree, base)) {
      this.#log.info({ taskId, worktree, base }, 'fast-forward')
      await this.#fastForward(worktree, base)
    } else {
      // Real divergence — do NOT rebase; leave the tree alone and warn.
      this.#log.warn(
        { taskId, worktree, branch, base },
        `divergence-warning: task branch diverged from origin/${base}; not rebasing automatically`,
      )
    }
    return { path: worktree, branch }
  }

  /**
   * Adelanta la branch de la task a `origin/<branch>` si el remoto está por delante y el avance
   * es fast-forward puro. Sin branch remota, ya al día, o con divergencia (commits locales que
   * el remoto no tiene), no toca nada — con divergencia sólo avisa, igual que el ff contra la
   * base. Corre después del autosalvage, así que el árbol ya está limpio.
   */
  async #syncWithRemoteBranch(taskId: string, worktree: string, branch: string): Promise<void> {
    const remote = `origin/${branch}`
    const exists = await this.#shell.run(
      ['git', 'rev-parse', '--verify', '--quiet', `refs/remotes/${remote}`],
      worktree,
    )
    if (exists.exitCode !== 0) return
    const behind = await this.#shell.run(
      ['git', 'merge-base', '--is-ancestor', 'HEAD', remote],
      worktree,
    )
    if (behind.exitCode !== 0) {
      this.#log.warn(
        { taskId, worktree, branch },
        `divergence-warning: la branch local tiene commits que ${remote} no tiene; no se sincroniza`,
      )
      return
    }
    const r = await this.#shell.run(['git', 'merge', '--ff-only', remote], worktree)
    if (r.exitCode !== 0) {
      throw new Error(`git merge --ff-only ${remote} failed: ${r.stderr || r.stdout}`)
    }
    this.#log.info({ taskId, worktree, branch }, `sync: adelantada a ${remote}`)
  }

  async #doEnsureLocalClone(dest: string, repo: CloneableRepo): Promise<string> {
    const ref = { owner: repo.githubOwner as string, repo: repo.githubRepo as string }
    const url = this.#cloneUrl({ githubOwner: ref.owner, githubRepo: ref.repo })
    // Clonado ahora o antes de un reinicio: las operaciones de red sobre `dest` (y sus worktrees,
    // por su `remote.origin.url`) piden la credencial de este repo.
    this.#credentials.remember(dest, url, ref)
    if (existsSync(join(dest, '.git'))) {
      // Un repo ya clonado antes de que la identidad o `gitSigningKeyPath` se
      // configuraran (el caso normal: `reposBase` persiste entre restarts)
      // nunca pasaría por el bloque de abajo — idempotente, así que correrlo
      // también acá es gratis y es lo que hace que activar la firma en un
      // deploy existente no dependa de re-clonar todo a mano. La identidad
      // también: una firma con un email que no es el de la llave no sale
      // Verified (roomie#980).
      await this.#configureIdentity(dest)
      await this.#configureSigning(dest)
      return dest
    }
    this.#log.info({ repo: repo.name, dest }, 'clone')
    mkdirSync(dirname(dest), { recursive: true })
    // URL siempre limpia: embeber el token acá lo persistiría en
    // `remote.origin.url` dentro de `.git/config`, y este clone es la base de
    // los worktrees de los agentes — cualquiera con fs.read (o un `git remote
    // -v`) podría leer el PAT. La credencial va por `-c` en cada comando de
    // red, que git no escribe a disco. Ver `authArgs` en `repoCredentials.ts`.
    const clone = await this.#shell.run(
      ['git', ...(await this.#credentials.argsFor(ref)), 'clone', url, dest],
      dirname(dest),
    )
    if (clone.exitCode !== 0) {
      throw new Error(`git clone failed for ${repo.name}: ${clone.stderr || clone.stdout}`)
    }
    await this.#configureIdentity(dest)
    await this.#configureSigning(dest)
    return dest
  }

  /** Local (not global) identity — worktrees created off this repo inherit
   *  it from the shared `.git` config, so the clone is the only place it's set. */
  async #configureIdentity(dest: string): Promise<void> {
    await this.#shell.run(['git', 'config', 'user.name', this.#gitAuthorName], dest)
    await this.#shell.run(['git', 'config', 'user.email', this.#gitAuthorEmail], dest)
  }

  /**
   * Firma SSH de commits, opt-in vía `gitSigningKeyPath`. Se setea local (no
   * global) por el mismo motivo que la identidad de arriba: los worktrees
   * comparten el `.git/config` del clone, así que alcanza con hacerlo acá una
   * vez.
   *
   * GitHub sólo marca "Verified" un commit creado por su propia API (Commits
   * API / Git Data API) O uno firmado criptográficamente — nunca un `git
   * push` de un commit sin firma, sin importar con qué token se autenticó el
   * push. Esta es la única de las dos vías que un `git commit` normal (el que
   * hace el agente vía `bash_run`, y el autosalvage de esta clase) puede
   * cumplir.
   *
   * Chequea que el archivo exista ANTES de prender `commit.gpgsign`: con la
   * key ausente/mal montada, `commit.gpgsign=true` sin key utilizable hace
   * fallar TODO `git commit` en el clone — incluido el autosalvage de
   * `#commitAll`, que puede tumbar un `getOrCreateWorktree` en el camino de
   * reuse. Degradar a "sin firmar" con un warn es preferible a romper el
   * worktree por un secreto mal provisto.
   *
   * **Reconcilia en las dos direcciones, no sólo prende.** `commit.gpgsign`
   * vive en el `.git/config` de un clone persistente (`reposBase` sobrevive
   * restarts, y esta función corre en CADA `ensureLocalClone`, no sólo al
   * clonar — ver la rama de "ya clonado" arriba). Si la key se rota/desmonta
   * o `gitSigningKeyPath` se saca de la config después de haber estado
   * prendida, un simple "no prender de nuevo" dejaría `commit.gpgsign=true`
   * pegado de una corrida anterior — exactamente el fallo que este chequeo
   * dice estar evitando. Por eso la rama "no usable" apaga explícito en vez
   * de sólo no encender.
   */
  async #configureSigning(dest: string): Promise<void> {
    const keyPath = this.#gitSigningKeyPath
    const usable = !!keyPath && this.#exists(keyPath)
    if (!usable) {
      if (keyPath) {
        this.#log.warn(
          { dest, gitSigningKeyPath: keyPath },
          'gitSigningKeyPath configurado pero el archivo no existe — commits sin firmar',
        )
      }
      await this.#unsetGpgSign(dest)
      return
    }
    await this.#shell.run(['git', 'config', 'gpg.format', 'ssh'], dest)
    await this.#shell.run(['git', 'config', 'user.signingkey', keyPath], dest)
    await this.#shell.run(['git', 'config', 'commit.gpgsign', 'true'], dest)
  }

  /** `--unset-all` sale con exit 5 si la key nunca estuvo seteada — no es un
   *  error, así que no se chequea el exit code (mismo criterio que el resto
   *  de los `git config` de este método). */
  async #unsetGpgSign(dest: string): Promise<void> {
    await this.#shell.run(['git', 'config', '--unset-all', 'commit.gpgsign'], dest)
  }

  async #doLaneWorktree(
    task: WorktreeNameSource,
    repoBasePath: string,
    lane: string,
    branch: string,
  ): Promise<{ path: string; branch: string }> {
    const path = this.laneWorktreePath(task, repoBasePath, lane)
    const exists = await this.#worktreeExists(repoBasePath, path)
    const ref = await this.#publishedRef(task.id, repoBasePath, branch)
    const r = exists
      ? await this.#shell.run(['git', 'checkout', '--detach', '--force', ref], path)
      : await this.#shell.run(['git', 'worktree', 'add', '--detach', path, ref], repoBasePath)
    if (r.exitCode !== 0) {
      throw new Error(
        `worktree del carril "${lane}" en "${path}": ${(r.stderr || r.stdout).trim()}`,
      )
    }
    this.#log.info(
      { taskId: task.id, worktree: path, lane, branch, ref, reused: exists },
      'lane worktree',
    )
    return { path, branch }
  }

  /** `origin/<branch>` si está publicada (lo que ve el PR), si no la branch local. Avisa cuando
   *  la local apunta a otro commit: es lo que antes dejaba al carril en un SHA viejo. */
  async #publishedRef(taskId: string, repoBasePath: string, branch: string): Promise<string> {
    const remote = `origin/${branch}`
    const head = (ref: string) =>
      this.#shell.run(['git', 'rev-parse', '--verify', '--quiet', `${ref}^{commit}`], repoBasePath)
    const published = await head(`refs/remotes/${remote}`)
    if (published.exitCode !== 0) return branch
    const local = await head(`refs/heads/${branch}`)
    if (local.exitCode === 0 && local.stdout.trim() !== published.stdout.trim()) {
      this.#log.warn(
        { taskId, branch, local: local.stdout.trim(), remote: published.stdout.trim() },
        `lane: la branch local no es ${remote}; el carril usa lo publicado`,
      )
    }
    return remote
  }

  /**
   * Deja el `node_modules` de `worktree` si falta y hay de dónde copiarlo (ver `nodeDeps.ts`), y lo
   * deja en la traza. Nunca tira: sin dependencias, el agente igual corre (y se le avisa).
   */
  async #ensureDependencies(
    worktree: string,
    repoBasePath: string,
    taskId: string,
  ): Promise<DependencyStatus> {
    try {
      const status = await this.#deps.ensure(
        worktree,
        repoBasePath,
        await this.#worktreePaths(repoBasePath),
      )
      if (status.kind === 'reused') {
        this.#log.info(
          { taskId, worktree, from: status.from, ms: status.ms },
          `node_modules copiado (mismo ${status.lockfile})`,
        )
      } else if (status.kind === 'missing') {
        this.#log.warn({ taskId, worktree }, `sin node_modules: ${status.reason}`)
      } else if (status.kind === 'stale') {
        this.#log.warn({ taskId, worktree }, `node_modules desfasado: ${status.detail}`)
      }
      return status
    } catch (err) {
      this.#log.warn({ taskId, worktree, err: String(err) }, 'node_modules: falló el reuso')
      return { kind: 'missing', lockfile: '', reason: `falló el reuso: ${String(err)}` }
    }
  }

  /** Los checkouts registrados del repo (el clone y sus worktrees), en el orden de git. */
  async #worktreePaths(repoBasePath: string): Promise<string[]> {
    const r = await this.#shell
      .run(['git', 'worktree', 'list', '--porcelain'], repoBasePath)
      .catch(() => undefined)
    if (r?.exitCode !== 0) return []
    return r.stdout
      .split('\n')
      .map((line) => line.trim().match(/^worktree (.+)$/)?.[1])
      .filter((p): p is string => p !== undefined)
  }

  /** Los worktrees de carril de `worktree` (`<worktree>--<carril>`), registrados en el repo. */
  async #laneWorktrees(repoBasePath: string, worktree: string): Promise<string[]> {
    // Best-effort: si no se puede listar, no se limpian los carriles — pero el borrado de la task
    // (su worktree y su branch) sigue igual.
    const r = await this.#shell
      .run(['git', 'worktree', 'list', '--porcelain'], repoBasePath)
      .catch(() => undefined)
    if (r?.exitCode !== 0) return []
    // `git worktree list` da paths canónicos (en macOS, `/private/var/…` por `/var/…`): se compara
    // contra la forma canónica, igual que `samePath`.
    const prefixes = [`${worktree}--`, `${canonicalPath(worktree)}--`]
    return r.stdout
      .split('\n')
      .map((line) => line.trim().match(/^worktree (.+)$/)?.[1])
      .filter(
        (p): p is string =>
          p !== undefined && prefixes.some((prefix) => canonicalPath(p).startsWith(prefix)),
      )
  }

  async #doRemove(
    task: WorktreeNameSource,
    repoBasePath: string,
    explicitBranch?: string,
    explicitPath?: string,
  ): Promise<void> {
    const taskId = task.id
    const branch = branchNameFor(taskId, explicitBranch)
    const worktree = explicitPath ?? this.worktreePath(task, repoBasePath)
    this.#log.info({ taskId, worktree, branch }, 'remove')
    this.harvestDependencies(worktree, repoBasePath)
    // Best-effort: remove worktree first (unlocks the branch), then the branch.
    // Non-zero exits are surfaced so the caller can decide (e.g. worktree missing).
    const rmWt = await this.#shell.run(
      ['git', 'worktree', 'remove', '--force', worktree],
      repoBasePath,
    )
    if (rmWt.exitCode !== 0) {
      this.#log.warn(
        { taskId, worktree, stderr: rmWt.stderr },
        'worktree remove failed — continuing to branch delete',
      )
    }
    // Los de carril son copias de lectura de esta misma task: se van con ella.
    for (const lane of await this.#laneWorktrees(repoBasePath, worktree)) {
      this.harvestDependencies(lane, repoBasePath)
      const rmLane = await this.#shell.run(
        ['git', 'worktree', 'remove', '--force', lane],
        repoBasePath,
      )
      if (rmLane.exitCode !== 0) {
        this.#log.warn(
          { taskId, worktree: lane, stderr: rmLane.stderr },
          'lane worktree remove failed',
        )
      }
    }
    const rmBr = await this.#shell.run(['git', 'branch', '-D', branch], repoBasePath)
    if (rmBr.exitCode !== 0) {
      this.#log.warn({ taskId, branch, stderr: rmBr.stderr }, 'branch delete failed')
    }
    this.#lastRunIds.delete(taskId)
  }

  /**
   * FIFO queue per repo. Each new caller waits for the current tail (success or
   * failure) to settle, then runs `fn`. When we're the last one out, we clear
   * the map entry to keep memory bounded.
   */
  async #withRepoLock<T>(repoBasePath: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.#repoLocks.get(repoBasePath) ?? Promise.resolve()
    const tail = prev.then(fn, fn) // ← run fn regardless of prev's outcome
    // Store a resolve-only version so subsequent waiters don't inherit rejections.
    const settled = tail.catch(() => undefined)
    this.#repoLocks.set(repoBasePath, settled)
    try {
      return await tail
    } finally {
      if (this.#repoLocks.get(repoBasePath) === settled) {
        this.#repoLocks.delete(repoBasePath)
      }
    }
  }

  // ── Git helpers (thin wrappers around #shell) ─────────────────────────

  /**
   * Base branch del repo = lo que apunta `origin/HEAD` (`origin/main`,
   * `origin/master`, …). Cae a `main` si el ref no está resuelto en el clone
   * — el resto de la clase ya asume `origin/main` al crear worktrees.
   */
  async #resolveBaseBranch(cwd: string): Promise<string> {
    const r = await this.#shell.run(
      ['git', 'symbolic-ref', '--short', '--quiet', 'refs/remotes/origin/HEAD'],
      cwd,
    )
    if (r.exitCode !== 0) return FALLBACK_BASE_BRANCH
    const short = r.stdout.trim().replace(/^origin\//, '')
    return short || FALLBACK_BASE_BRANCH
  }

  async #gitFetch(cwd: string): Promise<void> {
    const r = await this.#shell.run(
      ['git', ...(await this.#credentials.argsAt(cwd)), 'fetch', 'origin'],
      cwd,
    )
    if (r.exitCode !== 0) {
      throw new Error(`git fetch origin failed: ${r.stderr || r.stdout}`)
    }
  }

  async #worktreeExists(repoBasePath: string, path: string): Promise<boolean> {
    const r = await this.#shell.run(['git', 'worktree', 'list', '--porcelain'], repoBasePath)
    if (r.exitCode !== 0) return false
    // Porcelain output starts each block with `worktree <abs-path>`.
    return r.stdout.split('\n').some((line) => {
      const p = line.trim().match(/^worktree (.+)$/)?.[1]
      return !!p && samePath(p, path)
    })
  }

  async #branchExists(repoBasePath: string, branch: string): Promise<boolean> {
    const r = await this.#shell.run(
      ['git', 'rev-parse', '--verify', '--quiet', `refs/heads/${branch}`],
      repoBasePath,
    )
    return r.exitCode === 0
  }

  /**
   * Cadena de fallbacks para materializar el worktree. Cubre, en orden:
   *   1. la branch ya existe local (sobrevivió a un worktree removido) → reattach;
   *   2. existe sólo en el remoto → crear la local trackeando `origin/<branch>`;
   *   3. no existe en ningún lado → sacarla de `origin/<base>`;
   *   4. repo sin remoto resuelto (o `origin/<base>` sin fetch) → de la base local.
   *
   * La base es la resuelta del repo (`origin/HEAD`), no `main` hardcodeado:
   * un repo con `master` fallaba en el intento único que había antes.
   */
  async #createWorktree(repoBasePath: string, worktree: string, branch: string): Promise<void> {
    const base = await this.#resolveBaseBranch(repoBasePath)
    const attempts: string[][] = []
    if (await this.#branchExists(repoBasePath, branch)) {
      attempts.push(['worktree', 'add', worktree, branch])
    }
    attempts.push(
      ['worktree', 'add', '-b', branch, worktree, `origin/${branch}`],
      ['worktree', 'add', '-b', branch, worktree, `origin/${base}`],
      ['worktree', 'add', '-b', branch, worktree, base],
    )

    const errors: string[] = []
    for (const args of attempts) {
      const r = await this.#shell.run(['git', ...args], repoBasePath)
      if (r.exitCode === 0) return
      errors.push(`${args.join(' ')} → ${(r.stderr || r.stdout).trim()}`)
    }
    throw new Error(
      `git worktree add failed for branch "${branch}" en "${worktree}":\n${errors.join('\n')}`,
    )
  }

  /** Branch checkouteada en `worktreePath`, si el repo lo tiene registrado. */
  async #branchOfWorktree(repoBasePath: string, worktreePath: string): Promise<string | undefined> {
    const r = await this.#shell.run(['git', 'worktree', 'list', '--porcelain'], repoBasePath)
    if (r.exitCode !== 0) return undefined
    for (const block of r.stdout.split('\n\n')) {
      const p = block.match(/^worktree (.+)$/m)?.[1]?.trim()
      if (!p || !samePath(p, worktreePath)) continue
      return block.match(/^branch refs\/heads\/(.+)$/m)?.[1]?.trim()
    }
    return undefined
  }

  /** Path del worktree que tiene `branch` checkouteada, si alguno. */
  async #worktreeForBranch(repoBasePath: string, branch: string): Promise<string | undefined> {
    const r = await this.#shell.run(['git', 'worktree', 'list', '--porcelain'], repoBasePath)
    if (r.exitCode !== 0) return undefined
    for (const block of r.stdout.split('\n\n')) {
      const ref = block.match(/^branch refs\/heads\/(.+)$/m)?.[1]?.trim()
      if (ref === branch) return block.match(/^worktree (.+)$/m)?.[1]?.trim()
    }
    return undefined
  }

  async #statusDirty(worktree: string): Promise<boolean> {
    const r = await this.#shell.run(['git', 'status', '--porcelain'], worktree)
    if (r.exitCode !== 0) {
      throw new Error(`git status --porcelain failed: ${r.stderr || r.stdout}`)
    }
    return r.stdout.trim().length > 0
  }

  /**
   * Commit interno de bookkeeping (autosalvage) — no del flujo del agente.
   * `--no-verify` porque forzar hooks de un repo ajeno (lint-staged,
   * commitlint) a correr contra un mensaje "WIP autosalvage" no tiene
   * sentido semántico, y hace que el reuse del worktree dependa del
   * toolchain del repo target (versión de Node, tokens npm, etc.) en vez de
   * sólo de git.
   */
  async #commitAll(worktree: string, message: string): Promise<void> {
    const add = await this.#shell.run(['git', 'add', '-A'], worktree)
    if (add.exitCode !== 0) {
      throw new Error(`git add -A failed: ${add.stderr || add.stdout}`)
    }
    const commit = await this.#shell.run(
      ['git', 'commit', '-m', message, '--allow-empty', '--no-verify'],
      worktree,
    )
    if (commit.exitCode !== 0) {
      throw new Error(`git commit failed: ${commit.stderr || commit.stdout}`)
    }
  }

  /**
   * True iff HEAD is an ancestor of `origin/<base>` — i.e. the task branch has
   * no commits of its own and can be fast-forwarded cleanly.
   */
  async #isFastForwardable(worktree: string, base: string): Promise<boolean> {
    const r = await this.#shell.run(
      ['git', 'merge-base', '--is-ancestor', 'HEAD', `origin/${base}`],
      worktree,
    )
    return r.exitCode === 0
  }

  async #fastForward(worktree: string, base: string): Promise<void> {
    const r = await this.#shell.run(['git', 'merge', '--ff-only', `origin/${base}`], worktree)
    if (r.exitCode !== 0) {
      throw new Error(`git merge --ff-only origin/${base} failed: ${r.stderr || r.stdout}`)
    }
  }
}

/**
 * Dónde anota un worktree qué corrida lo usó último: en su directorio de admin de git
 * (`<clone>/.git/worktrees/<nombre>`, el que nombra su `.git`), fuera del árbol — `git status` no
 * lo ve, el agente no lo commitea, y sobrevive a un reinicio del runner (el caso del autosalvage:
 * la corrida que murió con el proceso dejó cambios sin commitear).
 */
function runMarkerPath(worktree: string): string | undefined {
  try {
    const gitdir = /^gitdir:\s*(.+)$/m.exec(readFileSync(join(worktree, '.git'), 'utf8'))?.[1]
    return gitdir ? join(resolve(worktree, gitdir.trim()), 'ia-flow-run-id') : undefined
  } catch {
    return undefined
  }
}

function readRunMarker(worktree: string): string | undefined {
  const marker = runMarkerPath(worktree)
  if (!marker) return undefined
  try {
    return readFileSync(marker, 'utf8').trim() || undefined
  } catch {
    return undefined
  }
}

/** Dónde se anota quién usa cada copia de `snapshots/`. */
const OWNERS = '.owners'
const ownerFile = (base: string, id: string) => join(base, 'snapshots', OWNERS, `${id}.json`)

/** El espacio de PIDs de este proceso (Linux: `/proc/self/ns/pid`); en otros SO, ninguno. Dos
 *  contenedores con el mismo hostname y distinto espacio no pueden mirar sus PIDs. */
function pidNamespace(): string | undefined {
  try {
    return readlinkSync('/proc/self/ns/pid')
  } catch {
    return undefined
  }
}

/** Una copia sin dueño vivo: su proceso era de esta máquina (mismo host y espacio de PIDs) y ya no
 *  está, o pasó `maxAgeMs` (también la de otra máquina u otro contenedor, o una sin dueño). */
function orphaned(owner: string, path: string, maxAgeMs: number): boolean {
  let info: { pid?: number; host?: string; ns?: string; at?: number } = {}
  try {
    info = JSON.parse(readFileSync(owner, 'utf8'))
  } catch {
    // sin dueño anotado: sólo cuenta la edad
  }
  const at = typeof info.at === 'number' ? info.at : statSync(path).mtimeMs
  if (Date.now() - at > maxAgeMs) return true
  if (info.host !== hostname() || info.ns !== pidNamespace() || typeof info.pid !== 'number') {
    return false
  }
  try {
    process.kill(info.pid, 0)
    return false
  } catch (err) {
    // EPERM: vive, de otro usuario.
    return (err as NodeJS.ErrnoException).code === 'ESRCH'
  }
}
