/**
 * Los worktrees de un PR que ya se cerró. Cuando el PR de una branch se mergea, lo que hay en disco
 * para esa branch —su worktree, los de carril (`<worktree>--<lane>`) y la branch local— ya no lo va
 * a usar nadie: la siguiente corrida de la task, si la hay, arranca de `main`. Sin esto quedan para
 * siempre: el guard de `isWorktreeSafeToRemove` nunca da el visto bueno después de un squash merge
 * (los commits de la branch no están en ninguna branch remota y la del PR ya se borró), así que ni
 * el fin de corrida ni el `sweep` de `HostWorktrees` los tocan.
 *
 * Lo corren el runner (sobre su workspace) y cada host (sobre el suyo): recorre los clones de
 * `<reposBase>/<owner>/<repo>`, y por cada worktree con branch le pregunta a GitHub por sus PRs.
 *
 * - **Algún PR abierto, o ninguno**: queda. Una branch sin PR es trabajo en curso.
 * - **Mergeado**: se borra con `--force`. Lo que tenía ya está en la base: un commit local que el
 *   squash no trae es una copia vieja de lo que se mergeó.
 * - **Cerrado sin merge**: se borra si no tiene trabajo afuera del remoto (`isWorktreeSafeToRemove`)
 *   — un PR cerrado se puede reabrir, y GitHub sólo guarda lo que llegó a pushearse. Si lo tiene,
 *   espera `salvageAfterMs` desde el cierre por si se reabre; después lo guarda en
 *   `<salvageDir>/<owner>/<repo>/` (`salvageWorktree`) y lo borra. Sin eso quedaba para siempre.
 *
 * Un carril sin el worktree de su task (`<worktree>--<lane>` sin `<worktree>`: la task corrió en
 * otro host, o su worktree se borró por otro camino) no cuelga de ninguna branch: se decide por los
 * PRs de su commit. Es de lectura (ver `getOrCreateLaneWorktree`), así que con el PR cerrado se va,
 * mergeado o no.
 *
 * Nunca lo hace antes de `graceMs` desde el cierre (lo que corre por el merge —la retrospectiva, un
 * comentario tardío— termina antes), ni si el worktree o uno de sus carriles está en uso (`busy`).
 * Ante cualquier duda (GitHub no contesta, git falla), queda: lo reintenta el próximo barrido.
 */
import { readdirSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import type { GithubClient } from '@ia-flow/github-api'
import type { ShellRunner, WorkspaceManager } from '@ia-flow/workspace'
import { type GithubOfRepo, githubOf } from '../github/InstallationClients.js'
import { salvageWorktree } from './salvageWorktree.js'

/** Cada cuánto barre (además de al arrancar). */
export const CLOSED_PR_SWEEP_INTERVAL_MS = 10 * 60_000

/** Cuánto espera desde el cierre del PR antes de borrar. */
export const CLOSED_PR_GRACE_MS = 15 * 60_000

/** Cuánto espera un PR cerrado sin merge, con trabajo afuera del remoto, antes de guardarlo y borrarlo. */
export const CLOSED_PR_SALVAGE_MS = 7 * 24 * 60 * 60_000

/** Lo que importa de un PR para decidir. */
export interface BranchPullRequest {
  number: number
  open: boolean
  merged: boolean
  /** ISO; sólo en uno cerrado. */
  closedAt?: string
}

/** Los PRs (abiertos y cerrados) de `owner/repo`: los de una branch, o los que traen un commit. */
export interface PullRequestLookup {
  ofBranch(owner: string, repo: string, branch: string): Promise<BranchPullRequest[]>
  ofCommit(owner: string, repo: string, sha: string): Promise<BranchPullRequest[]>
}

export interface ClosedPrWorktreesOptions {
  shell: ShellRunner
  workspace: Pick<WorkspaceManager, 'removeWorktree' | 'isWorktreeSafeToRemove'>
  /** Donde viven los clones: `<reposBase>/<owner>/<repo>`. */
  reposBase: string
  pullRequests: PullRequestLookup
  /** Si una corrida está usando ese worktree. Sin él, nadie. */
  busy?: (path: string) => boolean
  log: { info: (line: string) => void; warn: (line: string) => void }
  graceMs?: number
  salvageAfterMs?: number
  /** Donde guarda el trabajo de lo que borra sin pushear. Default: `salvage/` junto a `reposBase`. */
  salvageDir?: string
  /** Default: `salvageWorktree` sobre `shell`. */
  salvage?: (worktree: string, branch: string, dest: string) => Promise<string[]>
  now?: () => number
}

interface ListedWorktree {
  path: string
  /** El commit en el que está. */
  head?: string
  /** Sin branch: HEAD separado (un carril). */
  branch?: string
}

interface Clone {
  owner: string
  repo: string
  path: string
}

/** Un worktree con branch y los carriles que cuelgan de él. */
interface TaskWorktree {
  path: string
  branch: string
  lanes: string[]
}

export class ClosedPrWorktrees {
  readonly #opts: ClosedPrWorktreesOptions
  #running: Promise<string[]> | undefined

  constructor(opts: ClosedPrWorktreesOptions) {
    this.#opts = opts
  }

  /** Un barrido. Si ya hay uno en curso, devuelve ése. Devuelve los worktrees borrados. */
  sweep(): Promise<string[]> {
    this.#running ??= this.#sweep().finally(() => {
      this.#running = undefined
    })
    return this.#running
  }

  async #sweep(): Promise<string[]> {
    const removed: string[] = []
    for (const clone of this.#clones()) {
      await this.#opts.shell.run(['git', 'worktree', 'prune'], clone.path)
      const listed = await this.#listed(clone.path)
      for (const task of taskWorktrees(listed)) {
        if (await this.#release(clone, task)) removed.push(task.path)
      }
      for (const lane of orphanLanes(listed)) {
        if (await this.#releaseLane(clone, lane)) removed.push(lane.path)
      }
    }
    return removed
  }

  /** Los clones de `<reposBase>/<owner>/<repo>`. Sin la carpeta (nada clonado todavía), ninguno. */
  #clones(): Clone[] {
    const clones: Clone[] = []
    for (const owner of subdirs(this.#opts.reposBase)) {
      for (const repo of subdirs(join(this.#opts.reposBase, owner))) {
        clones.push({ owner, repo, path: join(this.#opts.reposBase, owner, repo) })
      }
    }
    return clones
  }

  /** Los worktrees del clone, sin el clone mismo. Si git falla, ninguno. */
  async #listed(clone: string): Promise<ListedWorktree[]> {
    const r = await this.#opts.shell.run(['git', 'worktree', 'list', '--porcelain'], clone)
    if (r.exitCode !== 0) return []
    // El primero es siempre el clone mismo.
    return parseWorktreeList(r.stdout).slice(1)
  }

  /** Cuánto hace que se cerró `pr`, si ya pasó el margen; si no, `undefined`. */
  #closedFor(pr: BranchPullRequest): number | undefined {
    const closedFor = (this.#opts.now?.() ?? Date.now()) - Date.parse(pr.closedAt ?? '')
    return closedFor >= (this.#opts.graceMs ?? CLOSED_PR_GRACE_MS) ? closedFor : undefined
  }

  async #release(clone: Clone, task: TaskWorktree): Promise<boolean> {
    const { log } = this.#opts
    let prs: BranchPullRequest[]
    try {
      prs = await this.#opts.pullRequests.ofBranch(clone.owner, clone.repo, task.branch)
    } catch (err) {
      log.warn(`[workspace] no se pudo consultar el PR de ${task.branch}: ${err}`)
      return false
    }
    const pr = closedPullRequest(prs)
    if (!pr) return false
    const closedFor = this.#closedFor(pr)
    if (closedFor === undefined) return false
    const busy = this.#opts.busy
    if (busy && [task.path, ...task.lanes].some((path) => busy(path))) return false
    const what = `${task.path} (${task.branch}, PR #${pr.number} ${pr.merged ? 'mergeado' : 'cerrado'})`
    const saved = pr.merged ? [] : await this.#unpushedWork(clone, task, pr, closedFor, what)
    if (!saved) return false
    try {
      // Borra también los carriles y la branch local.
      await this.#opts.workspace.removeWorktree(
        basename(task.path),
        clone.path,
        task.branch,
        task.path,
      )
    } catch (err) {
      log.warn(`[workspace] no se pudo borrar ${what}: ${err}`)
      return false
    }
    log.info(
      `[workspace] worktree borrado: ${what}${saved.length > 0 ? `; su trabajo quedó en ${saved.join(', ')}` : ''}`,
    )
    return true
  }

  /**
   * Lo de un PR cerrado sin merge: nada que guardar si todo está en el remoto; si no, `undefined`
   * (queda) hasta `salvageAfterMs` desde el cierre, y después los archivos donde quedó guardado.
   */
  async #unpushedWork(
    clone: Clone,
    task: TaskWorktree,
    pr: BranchPullRequest,
    closedFor: number,
    what: string,
  ): Promise<string[] | undefined> {
    const { log } = this.#opts
    const safe = await this.#opts.workspace
      .isWorktreeSafeToRemove(task.path, task.branch)
      .catch(() => false)
    if (safe) return []
    if (closedFor < (this.#opts.salvageAfterMs ?? CLOSED_PR_SALVAGE_MS)) {
      log.warn(`[workspace] ${what} tiene trabajo afuera del remoto: no se borra todavía`)
      return undefined
    }
    const dest = join(
      this.#opts.salvageDir ?? join(dirname(this.#opts.reposBase), 'salvage'),
      clone.owner,
      clone.repo,
      `${basename(task.path)}-pr${pr.number}`,
    )
    const salvage =
      this.#opts.salvage ??
      ((worktree, branch, to) => salvageWorktree(this.#opts.shell, worktree, branch, to))
    try {
      return await salvage(task.path, task.branch, dest)
    } catch (err) {
      log.warn(`[workspace] no se pudo guardar el trabajo de ${what}: queda. ${err}`)
      return undefined
    }
  }

  /** Un carril sin el worktree de su task: se va cuando se cerró el PR que trae su commit. */
  async #releaseLane(clone: Clone, lane: Required<Pick<ListedWorktree, 'path' | 'head'>>) {
    const { log } = this.#opts
    let prs: BranchPullRequest[]
    try {
      prs = await this.#opts.pullRequests.ofCommit(clone.owner, clone.repo, lane.head)
    } catch (err) {
      log.warn(`[workspace] no se pudo consultar el PR de ${lane.head}: ${err}`)
      return false
    }
    const pr = closedPullRequest(prs)
    if (!pr || this.#closedFor(pr) === undefined) return false
    if (this.#opts.busy?.(lane.path)) return false
    const what = `${lane.path} (PR #${pr.number} ${pr.merged ? 'mergeado' : 'cerrado'})`
    const r = await this.#opts.shell.run(
      ['git', 'worktree', 'remove', '--force', lane.path],
      clone.path,
    )
    if (r.exitCode !== 0) {
      log.warn(`[workspace] no se pudo borrar el carril ${what}: ${(r.stderr || r.stdout).trim()}`)
      return false
    }
    log.info(`[workspace] carril sin su task borrado: ${what}`)
    return true
  }
}

/** Los worktrees con branch, cada uno con sus carriles (`<path>--<lane>`, sin branch). */
function taskWorktrees(listed: ListedWorktree[]): TaskWorktree[] {
  return listed
    .filter((wt): wt is ListedWorktree & { branch: string } => wt.branch !== undefined)
    .map((wt) => ({
      path: wt.path,
      branch: wt.branch,
      lanes: listed
        .filter((lane) => lane.branch === undefined && lane.path.startsWith(`${wt.path}--`))
        .map((lane) => lane.path),
    }))
}

/** Los carriles (`<path>--<lane>`, sin branch) cuyo `<path>` no está entre los worktrees con branch. */
export function orphanLanes(
  listed: ListedWorktree[],
): Required<Pick<ListedWorktree, 'path' | 'head'>>[] {
  const tasks = listed.filter((wt) => wt.branch !== undefined).map((wt) => `${wt.path}--`)
  return listed
    .filter((wt): wt is ListedWorktree & { head: string } => wt.branch === undefined && !!wt.head)
    .filter((wt) => basename(wt.path).includes('--'))
    .filter((wt) => !tasks.some((prefix) => wt.path.startsWith(prefix)))
    .map(({ path, head }) => ({ path, head }))
}

/**
 * El PR por el que se suelta la branch: ninguno si hay alguno abierto (la branch sigue viva); si
 * no, el último cerrado.
 */
export function closedPullRequest(prs: BranchPullRequest[]): BranchPullRequest | undefined {
  if (prs.length === 0 || prs.some((pr) => pr.open)) return undefined
  return [...prs].sort((a, b) => (b.closedAt ?? '').localeCompare(a.closedAt ?? ''))[0]
}

/** `git worktree list --porcelain`: un bloque por worktree, separados por una línea vacía. */
export function parseWorktreeList(output: string): ListedWorktree[] {
  const worktrees: ListedWorktree[] = []
  for (const block of output.split(/\n\s*\n/)) {
    const field = (name: string) =>
      block
        .split('\n')
        .find((line) => line.startsWith(`${name} `))
        ?.slice(name.length + 1)
        .trim()
    const path = field('worktree')
    const head = field('HEAD')
    const branch = field('branch')?.replace(/^refs\/heads\//, '')
    if (path) worktrees.push({ path, ...(head ? { head } : {}), ...(branch ? { branch } : {}) })
  }
  return worktrees
}

/** Los PRs de una branch o de un commit, por la REST de GitHub: con un cliente fijo o con el de
 *  cada repo (el runner: el de su instalación). */
export function githubPullRequests(
  github: GithubOfRepo<Pick<GithubClient, 'requestJson'>>,
): PullRequestLookup {
  const list = async (owner: string, repo: string, path: string): Promise<BranchPullRequest[]> => {
    const rows = await githubOf(github, owner, repo).requestJson<
      { number: number; state: string; merged_at: string | null; closed_at: string | null }[]
    >(path)
    return rows.map((row) => ({
      number: row.number,
      open: row.state === 'open',
      merged: row.merged_at !== null,
      ...(row.closed_at ? { closedAt: row.closed_at } : {}),
    }))
  }
  return {
    ofBranch: (owner, repo, branch) => {
      const query = new URLSearchParams({
        head: `${owner}:${branch}`,
        state: 'all',
        per_page: '20',
      })
      return list(owner, repo, `/repos/${owner}/${repo}/pulls?${query}`)
    },
    ofCommit: (owner, repo, sha) =>
      list(
        owner,
        repo,
        `/repos/${owner}/${repo}/commits/${encodeURIComponent(sha)}/pulls?per_page=20`,
      ),
  }
}

function subdirs(path: string): string[] {
  try {
    return readdirSync(path, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
      .map((entry) => entry.name)
  } catch {
    return []
  }
}
