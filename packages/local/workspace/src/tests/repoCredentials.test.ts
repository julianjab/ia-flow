/**
 * La credencial por repo: dos repos (dos remotos bare locales, `file://`) clonan, traen, publican y
 * borran su branch remota, cada uno con SU token. git es real (`NodeShellRunner`); el token se lee
 * del `-c http.https://github.com/.extraHeader` que recibe cada comando —contra `file://` git no lo
 * usa, así que nada sale a la red—.
 */
import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { type GitRepoRef, parseGithubRemote } from '../repoCredentials.js'
import { NodeShellRunner, type ShellResult, type ShellRunner } from '../shell.js'
import { WorkspaceManager } from '../WorkspaceManager.js'

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
    cwd,
    encoding: 'utf8',
  }).trim()

/** Un "GitHub" local para `name`: un bare con `main` y la branch `ia-flow/7`. */
function fakeRemote(root: string, name: string): string {
  const bare = join(root, `${name}.git`)
  const seed = join(root, `${name}-seed`)
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', bare])
  execFileSync('git', ['clone', '-q', bare, seed])
  writeFileSync(join(seed, 'README.md'), `${name}\n`)
  git(seed, 'add', '.')
  git(seed, 'commit', '-q', '-m', 'base')
  git(seed, 'push', '-q', 'origin', 'HEAD:main')
  git(seed, 'push', '-q', 'origin', 'HEAD:refs/heads/ia-flow/7')
  return bare
}

const NETWORK = new Set(['clone', 'fetch', 'ls-remote', 'push'])

interface NetworkCall {
  command: string
  /** El repo de la llamada, por su cwd o su URL (`alpha` o `bravo`). */
  repo: string | undefined
  token: string | undefined
}

/** git real, y de cada comando de red: qué subcomando, de qué repo y con qué token. */
class RecordingShell implements ShellRunner {
  readonly network: NetworkCall[] = []
  readonly #inner = new NodeShellRunner()

  async run(args: string[], cwd: string): Promise<ShellResult> {
    const command = args.slice(1).find((arg, i, rest) => rest[i - 1] !== '-c' && arg !== '-c')
    if (command && NETWORK.has(command)) {
      const header = args.find((arg) => arg.startsWith('http.https://github.com/.extraHeader='))
      const basic = header?.split('Basic ')[1]
      const token = basic
        ? Buffer.from(basic, 'base64')
            .toString()
            .replace(/^x-access-token:/, '')
        : undefined
      const where = [cwd, ...args].join(' ')
      const repo = ['alpha', 'bravo'].find((name) =>
        new RegExp(`/${name}(\\.git)?(/|\\s|$)`).test(where),
      )
      this.network.push({ command, repo, token })
    }
    return this.#inner.run(args, cwd)
  }
}

const TOKENS: Record<string, string> = { alpha: 'tok-42', bravo: 'tok-77' }

// Decenas de procesos de git real: solos tardan 2-5 s, y con la máquina cargada pasan los 5 s por
// defecto.
describe('a token per repo', { timeout: 20_000 }, () => {
  it('two repos of two installations clone, fetch, push and delete each with its own token', async () => {
    const root = mkdtempSync(join(tmpdir(), 'wm-tokens-'))
    const bares: Record<string, string> = {
      alpha: fakeRemote(root, 'alpha'),
      bravo: fakeRemote(root, 'bravo'),
    }
    const asked: Array<GitRepoRef | undefined> = []
    const shell = new RecordingShell()
    const wm = new WorkspaceManager(shell, {
      reposBase: join(root, 'repos'),
      worktreeBase: join(root, 'worktrees'),
      cloneUrl: (repo) => `file://${bares[repo.githubRepo]}`,
      githubToken: async (repo) => {
        asked.push(repo)
        return repo ? TOKENS[repo.repo] : undefined
      },
    })

    const repoOf = (name: string) => ({ name, githubOwner: 'acme', githubRepo: name })
    const clones = {
      alpha: await wm.ensureLocalClone(repoOf('alpha')),
      bravo: await wm.ensureLocalClone(repoOf('bravo')),
    }
    // Intercalados: la credencial sale del repo de cada operación, no de la última que se pidió.
    const worktrees: Record<string, string> = {}
    for (const name of ['bravo', 'alpha'] as const) {
      const { path } = await wm.getOrCreateWorktree(
        { id: `acme/${name}#7`, issueNumber: 7 },
        clones[name],
        { branch: 'ia-flow/7' },
      )
      worktrees[name] = path
      writeFileSync(join(path, 'change.txt'), `${name}\n`)
      git(path, 'add', '.')
      git(path, 'commit', '-q', '-m', `change ${name}`)
    }
    expect(await wm.publishBranch(worktrees.alpha as string, 'ia-flow/7')).toEqual({
      status: 'pushed',
      commits: 1,
    })
    expect(await wm.publishBranch(worktrees.bravo as string, 'ia-flow/7')).toEqual({
      status: 'pushed',
      commits: 1,
    })
    expect(await wm.isWorktreeSafeToRemove(worktrees.bravo as string, 'ia-flow/7')).toBe(true)
    await wm.deleteRemoteBranch(clones.alpha, 'ia-flow/7')
    await wm.deleteRemoteBranch(clones.bravo, 'ia-flow/7')

    // Lo pusheado llegó a cada remoto, y el borrado también.
    expect(git(root, '--git-dir', bares.alpha as string, 'branch', '--list', 'ia-flow/7')).toBe('')
    const commands = (name: string) =>
      shell.network.filter((call) => call.repo === name).map((call) => call.command)
    for (const name of ['alpha', 'bravo']) {
      expect(new Set(commands(name))).toEqual(new Set(['clone', 'fetch', 'ls-remote', 'push']))
    }
    // Cada comando de red, con el token de su repo; ninguno sin repo ni sin token.
    expect(shell.network.every((call) => call.repo !== undefined)).toBe(true)
    for (const call of shell.network) expect(call.token).toBe(TOKENS[call.repo as string])
    expect(asked).not.toContain(undefined)
  })

  it('a fixed token and a resolver without arguments keep working', async () => {
    const root = mkdtempSync(join(tmpdir(), 'wm-tokens-'))
    const bare = fakeRemote(root, 'alpha')
    for (const githubToken of ['tok-fixed', async () => 'tok-fixed']) {
      const shell = new RecordingShell()
      const base = mkdtempSync(join(root, 'wm-'))
      const wm = new WorkspaceManager(shell, {
        reposBase: join(base, 'repos'),
        worktreeBase: join(base, 'worktrees'),
        cloneUrl: () => `file://${bare}`,
        githubToken,
      })
      const clone = await wm.ensureLocalClone({
        name: 'alpha',
        githubOwner: 'acme',
        githubRepo: 'alpha',
      })
      await wm.getOrCreateWorktree({ id: 'acme/alpha#7', issueNumber: 7 }, clone, {
        branch: 'ia-flow/7',
      })
      expect(shell.network.map((call) => call.token)).toEqual(['tok-fixed', 'tok-fixed'])
    }
  })
})

describe('parseGithubRemote', () => {
  it('reads owner/repo from https, ssh and scp-like GitHub URLs', () => {
    const ref = { owner: 'acme', repo: 'one' }
    expect(parseGithubRemote('https://github.com/acme/one.git')).toEqual(ref)
    expect(parseGithubRemote('https://github.com/acme/one')).toEqual(ref)
    expect(parseGithubRemote('git@github.com:acme/one.git')).toEqual(ref)
    expect(parseGithubRemote('ssh://git@github.com/acme/one.git\n')).toEqual(ref)
  })

  it('anything else is not a GitHub repo', () => {
    expect(parseGithubRemote('file:///tmp/one.git')).toBeUndefined()
    expect(parseGithubRemote('https://gitlab.com/acme/one.git')).toBeUndefined()
    expect(parseGithubRemote('')).toBeUndefined()
  })
})
