/**
 * `createSnapshot` / `releaseSnapshot` con git REAL contra un repo bare local: la copia para leer
 * un repo sin task (la de un agente delegado).
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { NodeShellRunner } from '../shell.js'
import { WorkspaceManager } from '../WorkspaceManager.js'

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
    cwd,
    encoding: 'utf8',
  }).trim()

/** Un remoto con `main` y una branch de trabajo con otro contenido. */
function fakeRemote() {
  const dir = mkdtempSync(join(tmpdir(), 'wm-snap-remote-'))
  const bare = join(dir, 'api.git')
  const seed = join(dir, 'seed')
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', bare])
  execFileSync('git', ['clone', '-q', bare, seed])
  writeFileSync(join(seed, 'README.md'), 'main\n')
  git(seed, 'add', '.')
  git(seed, 'commit', '-q', '-m', 'base')
  git(seed, 'push', '-q', 'origin', 'HEAD:main')
  git(seed, 'checkout', '-q', '-b', 'feature')
  writeFileSync(join(seed, 'README.md'), 'feature\n')
  git(seed, 'commit', '-q', '-am', 'feature')
  git(seed, 'push', '-q', 'origin', 'feature')
  return { bare, seed }
}

function setup() {
  const remote = fakeRemote()
  const root = mkdtempSync(join(tmpdir(), 'wm-snap-root-'))
  const wm = new WorkspaceManager(new NodeShellRunner(), {
    reposBase: join(root, 'repos'),
    worktreeBase: join(root, 'worktrees'),
    cloneUrl: () => remote.bare,
  })
  return { remote, root, wm }
}

const repo = { name: 'api', githubOwner: 'acme', githubRepo: 'api' }

describe('WorkspaceManager snapshots', () => {
  it('checks out the default branch, freshly fetched and detached, and releases it', async () => {
    const { remote, root, wm } = setup()
    const clone = await wm.ensureLocalClone(repo)
    git(remote.seed, 'checkout', '-q', 'main')
    writeFileSync(join(remote.seed, 'README.md'), 'main v2\n')
    git(remote.seed, 'commit', '-q', '-am', 'v2')
    git(remote.seed, 'push', '-q', 'origin', 'main')

    const snap = await wm.createSnapshot(clone, 'delegate-1')
    expect(snap.path).toBe(join(root, 'worktrees', 'snapshots', 'delegate-1'))
    expect(snap.ref).toBe('origin/main')
    expect(readFileSync(join(snap.path, 'README.md'), 'utf8')).toBe('main v2\n')
    expect(git(snap.path, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe('HEAD')

    await wm.releaseSnapshot(clone, snap.path)
    expect(existsSync(snap.path)).toBe(false)
    expect(git(clone, 'worktree', 'list')).not.toContain('delegate-1')
    await wm.releaseSnapshot(clone, snap.path)
  })

  it('two snapshots of the same repo live side by side', async () => {
    const { wm } = setup()
    const clone = await wm.ensureLocalClone(repo)
    const [a, b] = await Promise.all([wm.createSnapshot(clone, 'a'), wm.createSnapshot(clone, 'b')])
    expect(a.path).not.toBe(b.path)
    expect(existsSync(join(a.path, 'README.md')) && existsSync(join(b.path, 'README.md'))).toBe(
      true,
    )
  })

  it('refuses ids that are not one path segment, a repeated id, and releasing outside snapshots/', async () => {
    const { wm } = setup()
    const clone = await wm.ensureLocalClone(repo)
    await expect(wm.createSnapshot(clone, '../x')).rejects.toThrow(/id inválido/)
    await expect(wm.createSnapshot(clone, 'a/b')).rejects.toThrow(/id inválido/)
    await wm.createSnapshot(clone, 'same')
    await expect(wm.createSnapshot(clone, 'same')).rejects.toThrow(/ya existe/)
    await expect(wm.releaseSnapshot(clone, clone)).rejects.toThrow(/no es una copia/)
  })
})
