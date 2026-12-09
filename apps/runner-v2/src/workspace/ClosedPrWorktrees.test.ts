import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ShellResult, ShellRunner } from '@ia-flow/workspace'
import {
  type BranchPullRequest,
  ClosedPrWorktrees,
  closedPullRequest,
  githubPullRequests,
  orphanLanes,
  parseWorktreeList,
} from './ClosedPrWorktrees.js'

const ok = (stdout = ''): ShellResult => ({ exitCode: 0, stdout, stderr: '' })

const NOW = Date.parse('2026-10-16T12:00:00Z')
const AN_HOUR_AGO = '2026-10-16T11:00:00Z'
const EIGHT_DAYS_AGO = '2026-10-08T12:00:00Z'
const A_MINUTE_AGO = '2026-10-16T11:59:00Z'

const merged = (closedAt = AN_HOUR_AGO): BranchPullRequest => ({
  number: 12,
  open: false,
  merged: true,
  closedAt,
})

type Tree = { path: string; branch?: string; head?: string }

/** El listado de un clone: el clone primero, después sus worktrees. */
function porcelain(clone: string, trees: Tree[]): string {
  return [{ path: clone, branch: 'main' }, ...trees]
    .map(({ path, branch, head }: Tree) =>
      [
        `worktree ${path}`,
        `HEAD ${head ?? 'abc123'}`,
        branch ? `branch refs/heads/${branch}` : 'detached',
      ].join('\n'),
    )
    .join('\n\n')
}

describe('ClosedPrWorktrees', () => {
  let reposBase: string
  let clone: string
  beforeEach(async () => {
    reposBase = await mkdtemp(join(tmpdir(), 'closed-prs-'))
    clone = join(reposBase, 'la-haus', 'eks')
    await mkdir(clone, { recursive: true })
  })
  afterEach(() => rm(reposBase, { recursive: true, force: true }))

  function sweeper(
    trees: Tree[],
    prs: Record<string, BranchPullRequest[] | Error>,
    over: {
      safe?: boolean
      busy?: (path: string) => boolean
      salvage?: (worktree: string, branch: string, dest: string) => Promise<string[]>
    } = {},
  ) {
    const commands: string[] = []
    const removed: unknown[][] = []
    const lines: string[] = []
    const asked: string[] = []
    const shell: ShellRunner = {
      run: async (argv, cwd) => {
        const cmd = argv.join(' ')
        commands.push(`${cmd} @ ${cwd}`)
        if (cmd === 'git worktree prune') return ok()
        if (cmd === 'git worktree list --porcelain') return ok(porcelain(clone, trees))
        if (cmd.startsWith('git worktree remove --force ')) return ok()
        throw new Error(`comando inesperado: ${cmd}`)
      },
    }
    const lookup = async (owner: string, repo: string, key: string) => {
      asked.push(`${owner}/${repo}:${key}`)
      const found = prs[key] ?? []
      if (found instanceof Error) throw found
      return found
    }
    const janitor = new ClosedPrWorktrees({
      shell,
      workspace: {
        removeWorktree: async (...args) => {
          removed.push(args)
        },
        isWorktreeSafeToRemove: async () => over.safe ?? true,
      },
      reposBase,
      pullRequests: { ofBranch: lookup, ofCommit: lookup },
      ...(over.busy ? { busy: over.busy } : {}),
      ...(over.salvage ? { salvage: over.salvage } : {}),
      log: {
        info: (line) => lines.push(`info ${line}`),
        warn: (line) => lines.push(`warn ${line}`),
      },
      now: () => NOW,
    })
    return { janitor, commands, removed, lines, asked }
  }

  it('a merged PR: the worktree goes, with its lanes and the local branch', async () => {
    const { janitor, removed, lines, asked, commands } = sweeper(
      [{ path: '/wt/task-7', branch: 'feat/x' }, { path: '/wt/task-7--reviewer' }],
      { 'feat/x': [merged()] },
    )
    expect(await janitor.sweep()).toEqual(['/wt/task-7'])
    expect(asked).toEqual(['la-haus/eks:feat/x'])
    // `removeWorktree` borra también los carriles y la branch local.
    expect(removed).toEqual([['task-7', clone, 'feat/x', '/wt/task-7']])
    expect(lines).toEqual([
      'info [workspace] worktree borrado: /wt/task-7 (feat/x, PR #12 mergeado)',
    ])
    expect(commands[0]).toBe(`git worktree prune @ ${clone}`)
  })

  it('merged without unpushed checks: a squash leaves local commits that are already in the base', async () => {
    const { janitor, removed } = sweeper(
      [{ path: '/wt/task-7', branch: 'feat/x' }],
      {
        'feat/x': [merged()],
      },
      { safe: false },
    )
    expect(await janitor.sweep()).toEqual(['/wt/task-7'])
    expect(removed).toHaveLength(1)
  })

  it('stays while the PR is open, has no PR, or was closed less than the grace period ago', async () => {
    const { janitor, removed } = sweeper(
      [
        { path: '/wt/task-1', branch: 'feat/open' },
        { path: '/wt/task-2', branch: 'feat/no-pr' },
        { path: '/wt/task-3', branch: 'feat/just-merged' },
        { path: '/wt/task-4', branch: 'feat/reopened' },
      ],
      {
        'feat/open': [{ number: 1, open: true, merged: false }],
        'feat/just-merged': [merged(A_MINUTE_AGO)],
        // Un PR cerrado y otro abierto de la misma branch: sigue viva.
        'feat/reopened': [merged(), { number: 2, open: true, merged: false }],
      },
    )
    expect(await janitor.sweep()).toEqual([])
    expect(removed).toEqual([])
  })

  it('closed without merge: goes right away only if nothing is outside the remote', async () => {
    const closed = { 'feat/x': [{ number: 3, open: false, merged: false, closedAt: AN_HOUR_AGO }] }
    const unsafe = sweeper([{ path: '/wt/task-7', branch: 'feat/x' }], closed, {
      safe: false,
      salvage: async () => {
        throw new Error('no debería guardar antes de tiempo')
      },
    })
    expect(await unsafe.janitor.sweep()).toEqual([])
    expect(unsafe.lines).toEqual([
      'warn [workspace] /wt/task-7 (feat/x, PR #3 cerrado) tiene trabajo afuera del remoto: no se borra todavía',
    ])
    const safe = sweeper([{ path: '/wt/task-7', branch: 'feat/x' }], closed, { safe: true })
    expect(await safe.janitor.sweep()).toEqual(['/wt/task-7'])
  })

  it('closed without merge a week ago with unpushed work: saves it, then removes the worktree', async () => {
    const saves: string[][] = []
    const { janitor, removed, lines } = sweeper(
      [{ path: '/wt/task-7', branch: 'feat/x' }],
      { 'feat/x': [{ number: 3, open: false, merged: false, closedAt: EIGHT_DAYS_AGO }] },
      {
        safe: false,
        salvage: async (worktree, branch, dest) => {
          saves.push([worktree, branch, dest])
          return [`${dest}.bundle`]
        },
      },
    )
    expect(await janitor.sweep()).toEqual(['/wt/task-7'])
    const dest = join(reposBase, '..', 'salvage', 'la-haus', 'eks', 'task-7-pr3')
    expect(saves).toEqual([['/wt/task-7', 'feat/x', dest]])
    expect(removed).toEqual([['task-7', clone, 'feat/x', '/wt/task-7']])
    expect(lines).toEqual([
      `info [workspace] worktree borrado: /wt/task-7 (feat/x, PR #3 cerrado); su trabajo quedó en ${dest}.bundle`,
    ])
  })

  it('a save that fails leaves the worktree for the next sweep', async () => {
    const { janitor, removed, lines } = sweeper(
      [{ path: '/wt/task-7', branch: 'feat/x' }],
      { 'feat/x': [{ number: 3, open: false, merged: false, closedAt: EIGHT_DAYS_AGO }] },
      {
        safe: false,
        salvage: async () => {
          throw new Error('disco lleno')
        },
      },
    )
    expect(await janitor.sweep()).toEqual([])
    expect(removed).toEqual([])
    expect(lines).toEqual([
      'warn [workspace] no se pudo guardar el trabajo de /wt/task-7 (feat/x, PR #3 cerrado): queda. Error: disco lleno',
    ])
  })

  it('never touches a worktree in use, nor one whose lane is', async () => {
    const { janitor, removed } = sweeper(
      [{ path: '/wt/task-7', branch: 'feat/x' }, { path: '/wt/task-7--e2e-visual-qa' }],
      { 'feat/x': [merged()] },
      { busy: (path) => path === '/wt/task-7--e2e-visual-qa' },
    )
    expect(await janitor.sweep()).toEqual([])
    expect(removed).toEqual([])
  })

  it('a GitHub that does not answer leaves it for the next sweep', async () => {
    const { janitor, removed, lines } = sweeper([{ path: '/wt/task-7', branch: 'feat/x' }], {
      'feat/x': new Error('502'),
    })
    expect(await janitor.sweep()).toEqual([])
    expect(removed).toEqual([])
    expect(lines).toEqual(['warn [workspace] no se pudo consultar el PR de feat/x: Error: 502'])
  })

  it('a lane without its task worktree goes once the PR of its commit is closed, merged or not', async () => {
    const { janitor, removed, lines, asked, commands } = sweeper(
      [
        { path: '/wt/task-9--reviewer', head: 'sha-merged' },
        { path: '/wt/task-8--e2e-backend-qa', head: 'sha-closed' },
      ],
      {
        'sha-merged': [merged()],
        'sha-closed': [{ number: 3, open: false, merged: false, closedAt: AN_HOUR_AGO }],
      },
    )
    expect(await janitor.sweep()).toEqual(['/wt/task-9--reviewer', '/wt/task-8--e2e-backend-qa'])
    expect(asked).toEqual(['la-haus/eks:sha-merged', 'la-haus/eks:sha-closed'])
    // Es de lectura: ni `isWorktreeSafeToRemove` ni branch que borrar.
    expect(removed).toEqual([])
    expect(commands).toContain(`git worktree remove --force /wt/task-9--reviewer @ ${clone}`)
    expect(lines).toEqual([
      'info [workspace] carril sin su task borrado: /wt/task-9--reviewer (PR #12 mergeado)',
      'info [workspace] carril sin su task borrado: /wt/task-8--e2e-backend-qa (PR #3 cerrado)',
    ])
  })

  it('a lane without its task worktree stays with its PR open, no PR, a recent close, or in use', async () => {
    const { janitor, commands } = sweeper(
      [
        { path: '/wt/task-1--reviewer', head: 'sha-open' },
        { path: '/wt/task-2--reviewer', head: 'sha-no-pr' },
        { path: '/wt/task-3--reviewer', head: 'sha-just-merged' },
        { path: '/wt/task-4--reviewer', head: 'sha-merged' },
      ],
      {
        'sha-open': [{ number: 1, open: true, merged: false }],
        'sha-just-merged': [merged(A_MINUTE_AGO)],
        'sha-merged': [merged()],
      },
      { busy: (path) => path === '/wt/task-4--reviewer' },
    )
    expect(await janitor.sweep()).toEqual([])
    expect(commands.filter((c) => c.startsWith('git worktree remove'))).toEqual([])
  })

  it('a lane whose task worktree is there is not asked about on its own', async () => {
    const { janitor, asked } = sweeper(
      [
        { path: '/wt/task-7', branch: 'feat/x' },
        { path: '/wt/task-7--reviewer', head: 'sha' },
      ],
      {},
    )
    expect(await janitor.sweep()).toEqual([])
    expect(asked).toEqual(['la-haus/eks:feat/x'])
  })

  it('nothing cloned yet: nothing to sweep', async () => {
    const { janitor, asked } = sweeper([], {})
    await rm(reposBase, { recursive: true, force: true })
    expect(await janitor.sweep()).toEqual([])
    expect(asked).toEqual([])
  })
})

describe('closedPullRequest', () => {
  it('none while one is open; otherwise the last one closed', () => {
    expect(closedPullRequest([])).toBeUndefined()
    expect(closedPullRequest([merged(), { number: 2, open: true, merged: false }])).toBeUndefined()
    const older = { number: 1, open: false, merged: false, closedAt: '2026-10-01T00:00:00Z' }
    expect(closedPullRequest([older, merged()])?.number).toBe(12)
  })
})

describe('parseWorktreeList', () => {
  it('path and branch of each block; a detached HEAD has no branch', () => {
    expect(
      parseWorktreeList(
        'worktree /repo\nHEAD a\nbranch refs/heads/main\n\nworktree /wt/t--r\nHEAD b\ndetached\nprunable gitdir file points to non-existent location\n',
      ),
    ).toEqual([
      { path: '/repo', head: 'a', branch: 'main' },
      { path: '/wt/t--r', head: 'b' },
    ])
  })
})

describe('orphanLanes', () => {
  it('detached worktrees named like a lane whose task worktree is not listed', () => {
    expect(
      orphanLanes([
        { path: '/wt/task-1', head: 'a', branch: 'feat/x' },
        { path: '/wt/task-1--reviewer', head: 'b' },
        { path: '/wt/task-2--reviewer', head: 'c' },
        // Separado pero sin forma de carril: no es de nadie que conozcamos.
        { path: '/wt/scratch', head: 'd' },
      ]),
    ).toEqual([{ path: '/wt/task-2--reviewer', head: 'c' }])
  })
})

describe('githubPullRequests', () => {
  it('asks for every PR of the branch head, or of the commit, and keeps what decides', async () => {
    const paths: string[] = []
    const lookup = githubPullRequests({
      requestJson: async <T>(path: string) => {
        paths.push(path)
        return [
          { number: 4, state: 'closed', merged_at: AN_HOUR_AGO, closed_at: AN_HOUR_AGO },
          { number: 5, state: 'open', merged_at: null, closed_at: null },
        ] as T
      },
    })
    expect(await lookup.ofBranch('la-haus', 'eks', 'feat/x')).toEqual([
      { number: 4, open: false, merged: true, closedAt: AN_HOUR_AGO },
      { number: 5, open: true, merged: false },
    ])
    await lookup.ofCommit('la-haus', 'eks', 'abc123')
    expect(paths).toEqual([
      '/repos/la-haus/eks/pulls?head=la-haus%3Afeat%2Fx&state=all&per_page=20',
      '/repos/la-haus/eks/commits/abc123/pulls?per_page=20',
    ])
  })
})
