/**
 * `createSnapshot` / `releaseSnapshot` con git REAL contra un repo bare local: la copia para leer
 * un repo sin task (la de un agente delegado).
 */
import { execFileSync } from 'node:child_process'
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { hostname, tmpdir } from 'node:os'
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

/** El espacio de PIDs de este proceso, como lo anota `createSnapshot` (Linux; en otros SO, nada). */
function ownNamespace(): string | undefined {
  try {
    return readlinkSync('/proc/self/ns/pid')
  } catch {
    return undefined
  }
}

/** Un PID que ningún proceso de esta máquina tiene ahora. */
function deadPid(): number {
  for (let pid = 4_000_000; pid > 30_000; pid -= 7919) {
    try {
      process.kill(pid, 0)
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ESRCH') return pid
    }
  }
  throw new Error('no encontré un PID libre')
}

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

    expect(statSync(join(root, 'worktrees', 'snapshots')).mode & 0o777).toBe(0o700)
    await wm.releaseSnapshot(clone, snap.path)
    expect(existsSync(snap.path)).toBe(false)
    expect(git(clone, 'worktree', 'list')).not.toContain('delegate-1')
    // Nada queda registrado en el gitdir del clone.
    const registered = join(clone, '.git', 'worktrees')
    expect(existsSync(registered) ? readdirSync(registered) : []).toEqual([])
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

  it('a checkout that fails halfway leaves neither the folder nor the registration', async () => {
    const { wm, root, remote } = setup()
    const clone = await wm.ensureLocalClone(repo)
    // Sin origin/HEAD resuelve a `main`; sin `main` en el remoto ni en el clone, `worktree add` falla.
    git(remote.bare, 'update-ref', '-d', 'refs/heads/main')
    git(clone, 'remote', 'set-head', 'origin', '-d')
    git(clone, 'update-ref', '-d', 'refs/remotes/origin/main')
    await expect(wm.createSnapshot(clone, 'broken')).rejects.toThrow(/snapshot de origin\/main/)
    expect(existsSync(join(root, 'worktrees', 'snapshots', 'broken'))).toBe(false)
    expect(git(clone, 'worktree', 'list')).not.toContain('broken')
  })

  it('sweepSnapshots leaves the copies of a live process alone, even from another manager', async () => {
    const { wm, root } = setup()
    const clone = await wm.ensureLocalClone(repo)
    const live = await wm.createSnapshot(clone, 'live-1')
    // Otro proceso (otra réplica, un `--event` a mano) sobre la misma base: su dueño sigue vivo.
    const other = new WorkspaceManager(new NodeShellRunner(), {
      reposBase: join(root, 'repos'),
      worktreeBase: join(root, 'worktrees'),
    })
    expect(await other.sweepSnapshots()).toBe(0)
    expect(existsSync(live.path)).toBe(true)
  })

  it('sweepSnapshots drops the copies of a dead process, and old ones, and prunes their registration', async () => {
    const { wm, root } = setup()
    const clone = await wm.ensureLocalClone(repo)
    const dead = await wm.createSnapshot(clone, 'dead-1')
    const old = await wm.createSnapshot(clone, 'old-1')
    const live = await wm.createSnapshot(clone, 'live-2')
    const owners = join(root, 'worktrees', 'snapshots', '.owners')
    // Un PID de esta máquina que no existe (no el de un proceso que terminó: en una máquina
    // cargada se reusa enseguida).
    const gone = deadPid()
    writeFileSync(
      join(owners, 'dead-1.json'),
      JSON.stringify({ pid: gone, host: hostname(), ns: ownNamespace(), at: Date.now() }),
    )
    // Uno de otra máquina, de hace dos días.
    writeFileSync(
      join(owners, 'old-1.json'),
      JSON.stringify({ pid: 1, host: 'otra', at: Date.now() - 48 * 3600_000 }),
    )
    // Uno de otro contenedor con el mismo hostname: su PID no se puede mirar, y no se toca.
    const sibling = await wm.createSnapshot(clone, 'sibling-1')
    writeFileSync(
      join(owners, 'sibling-1.json'),
      JSON.stringify({ pid: gone, host: hostname(), ns: 'pid:[1]', at: Date.now() }),
    )
    expect(await wm.sweepSnapshots()).toBe(2)
    expect(existsSync(sibling.path)).toBe(true)
    await wm.releaseSnapshot(clone, sibling.path)
    expect([existsSync(dead.path), existsSync(old.path), existsSync(live.path)]).toEqual([
      false,
      false,
      true,
    ])
    expect(readdirSync(owners)).toEqual(['live-2.json'])
    expect(git(clone, 'worktree', 'list')).not.toMatch(/dead-1|old-1/)
    await wm.releaseSnapshot(clone, live.path)
    expect(readdirSync(owners)).toEqual([])
  })
})
