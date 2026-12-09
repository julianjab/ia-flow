import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { NodeShellRunner } from '@ia-flow/workspace'
import { salvageWorktree } from './salvageWorktree.js'

const shell = new NodeShellRunner()

async function git(cwd: string, ...args: string[]): Promise<string> {
  const r = await shell.run(['git', ...args], cwd)
  if (r.exitCode !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`)
  return r.stdout.trim()
}

describe('salvageWorktree', () => {
  let root: string
  let worktree: string
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'salvage-'))
    const remote = join(root, 'remote.git')
    const clone = join(root, 'clone')
    worktree = join(root, 'task-7')
    await git(root, 'init', '--bare', '--initial-branch=main', remote)
    await git(root, 'clone', remote, clone)
    for (const [k, v] of [
      ['user.email', 'test@example.com'],
      ['user.name', 'test'],
      ['commit.gpgsign', 'false'],
    ] as const) {
      await git(clone, 'config', k, v)
    }
    await writeFile(join(clone, 'a.txt'), 'a\n')
    await git(clone, 'add', 'a.txt')
    await git(clone, 'commit', '-m', 'base')
    await git(clone, 'push', 'origin', 'main')
    await git(clone, 'worktree', 'add', '-b', 'feat/x', worktree)
  })
  afterEach(() => rm(root, { recursive: true, force: true }))

  it('unpushed commits go to a bundle, uncommitted changes and new files to a patch', async () => {
    await writeFile(join(worktree, 'b.txt'), 'b\n')
    await git(worktree, 'add', 'b.txt')
    await git(worktree, 'commit', '-m', 'local')
    await writeFile(join(worktree, 'a.txt'), 'a changed\n')
    await writeFile(join(worktree, 'new.txt'), 'new\n')
    const dest = join(root, 'salvage', 'la-haus', 'eks', 'task-7-pr3')

    expect(await salvageWorktree(shell, worktree, 'feat/x', dest)).toEqual([
      `${dest}.bundle`,
      `${dest}.patch`,
    ])
    // El bundle trae la branch con el commit local.
    expect(await git(worktree, 'bundle', 'list-heads', `${dest}.bundle`)).toContain(
      'refs/heads/feat/x',
    )
    const patch = await readFile(`${dest}.patch`, 'utf8')
    expect(patch).toContain('a changed')
    expect(patch).toContain('new.txt')
  })

  it('nothing outside the remote: nothing written', async () => {
    const dest = join(root, 'salvage', 'task-7-pr3')
    expect(await salvageWorktree(shell, worktree, 'feat/x', dest)).toEqual([])
    expect(existsSync(`${dest}.bundle`)).toBe(false)
  })

  it('throws when git fails, so the worktree is not removed', async () => {
    await expect(
      salvageWorktree(shell, worktree, 'feat/missing', join(root, 'salvage', 'x')),
    ).rejects.toThrow('git rev-list')
  })
})
