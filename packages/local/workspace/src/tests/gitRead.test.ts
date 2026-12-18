/**
 * Las `git_*` de solo lectura con git REAL: un clone con su remoto y un worktree desacoplado (como
 * la copia de `createSnapshot`), con un `.git/config` y un `.gitattributes` que intentan ejecutar
 * algo. Cada fila de la tabla de evasiones es un test; ninguno puede dejar su marca en disco.
 */
import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { PipelineExecutionContext } from '@ia-flow/agent-engine'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { GitReadAction } from '../actions/GitReadAction.js'
import { runGitRead, systemGit } from '../gitProcess.js'
import { gitVersionOk, parsePath, parseRev, scrubStderr } from '../gitRead.js'

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
    cwd,
    encoding: 'utf8',
  }).trim()

interface Fixture {
  clone: string
  copy: string
  markers: string
  first: string
  second: string
  unpushed: string
  blob: string
}

/** El clone (con su `origin`) y la copia: un worktree desacoplado de `origin/main`. */
function fixture(): Fixture {
  const root = mkdtempSync(join(tmpdir(), 'git-read-'))
  const bare = join(root, 'api.git')
  const seed = join(root, 'seed')
  const markers = join(root, 'markers')
  mkdirSync(markers)
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', bare])
  execFileSync('git', ['clone', '-q', bare, seed])
  writeFileSync(join(seed, 'notes.txt'), 'uno\ndos\n')
  writeFileSync(join(seed, '.gitattributes'), '*.txt diff=evil filter=evil\n')
  git(seed, 'add', '.')
  git(seed, 'commit', '-q', '-m', 'primero')
  const first = git(seed, 'rev-parse', 'HEAD')
  writeFileSync(join(seed, 'notes.txt'), 'uno\ndos\ntres\n')
  git(seed, 'commit', '-q', '-am', 'segundo: agrega tres')
  const second = git(seed, 'rev-parse', 'HEAD')
  // Un gitlink (submódulo) sin .gitmodules: nada tiene que ir a buscarlo.
  git(seed, 'update-index', '--add', '--cacheinfo', `160000,${first},vendor/sub`)
  git(seed, 'commit', '-q', '-m', 'submódulo')
  git(seed, 'push', '-q', 'origin', 'HEAD:main')
  // Un tag cuyo nombre es el prefijo corto del PRIMER commit, apuntando al segundo.
  git(seed, 'tag', first.slice(0, 7), second)
  git(seed, 'tag', 'evil', second)
  git(seed, 'push', '-q', '--tags', 'origin')

  const clone = join(root, 'clone')
  execFileSync('git', ['clone', '-q', bare, clone])
  const copy = join(root, 'worktrees', 'snapshots', 'one')
  git(clone, 'worktree', 'add', '-q', '--detach', copy, 'origin/main')
  // Un commit "firmado" (cabecera gpgsig) en origin/signed: con log.showSignature, git llamaría a
  // gpg.program para verificarlo.
  const tree = git(clone, 'rev-parse', `${second}^{tree}`)
  const signed = execFileSync('git', ['hash-object', '-t', 'commit', '-w', '--stdin'], {
    cwd: clone,
    encoding: 'utf8',
    input: [
      `tree ${tree}`,
      `parent ${second}`,
      'author t <t@t> 1700000000 +0000',
      'committer t <t@t> 1700000000 +0000',
      'gpgsig -----BEGIN PGP SIGNATURE-----',
      ' ',
      ' iQ==',
      ' -----END PGP SIGNATURE-----',
      '',
      'firmado',
      '',
    ].join('\n'),
  }).trim()
  git(clone, 'update-ref', 'refs/remotes/origin/signed', signed)
  // La rama local de OTRA task del mismo clone, sin pushear: su commit no se puede leer.
  const other = join(root, 'other-task')
  git(clone, 'worktree', 'add', '-q', '-b', 'ia-flow/9', other, 'origin/main')
  writeFileSync(join(other, 'secret.txt'), 'de otra task\n')
  git(other, 'add', '.')
  git(other, 'commit', '-q', '-m', 'otra task')
  const unpushed = git(other, 'rev-parse', 'HEAD')
  const blob = git(clone, 'rev-parse', `${second}:notes.txt`)
  // Lo que el clone podría ejecutar al leer, si algo lo dejara.
  const pwn = (name: string) => {
    const script = join(root, `${name}.sh`)
    writeFileSync(script, `#!/bin/sh\ntouch ${join(markers, name)}\ncat\n`)
    chmodSync(script, 0o755)
    return script
  }
  const config: Array<[string, string]> = [
    ['core.pager', pwn('pager')],
    ['core.fsmonitor', pwn('fsmonitor')],
    ['core.hooksPath', root],
    ['alias.log', `!${pwn('alias')}`],
    ['diff.external', pwn('external')],
    ['diff.evil.textconv', pwn('textconv')],
    ['diff.evil.command', pwn('command')],
    ['filter.evil.clean', pwn('clean')],
    ['filter.evil.smudge', 'cat'],
    ['log.showSignature', 'true'],
    ['gpg.program', pwn('gpg')],
  ]
  for (const [key, value] of config) git(clone, 'config', key, value)
  return { clone, copy, markers, first, second, unpushed, blob }
}

const ctx = {} as PipelineExecutionContext
const action = <K extends ConstructorParameters<typeof GitReadAction>[0]>(tool: K, dir: string) =>
  new GitReadAction(tool, { dirFor: async () => dir })
const run = (tool: Parameters<typeof action>[0], dir: string, input: Record<string, unknown>) =>
  Promise.resolve(action(tool, dir).asTool(ctx).handler(input))

let f: Fixture
beforeAll(() => {
  f = fixture()
})

const MARKERS = [
  'pager',
  'fsmonitor',
  'alias',
  'external',
  'textconv',
  'command',
  'clean',
  'gpg',
] as const
// Cada test mira sus marcas y las borra: una que aparece se le atribuye al test que la dejó.
afterEach(() => {
  const found = MARKERS.filter((marker) => existsSync(join(f.markers, marker)))
  for (const marker of found) rmSync(join(f.markers, marker))
  expect(found).toEqual([])
})

describe('git_*: what they read', () => {
  it('log, show, diff, blame and ls_files read the copy', async () => {
    expect(await run('git_log', f.copy, { detail: 'oneline' })).toContain('segundo: agrega tres')
    expect(await run('git_show', f.copy, { rev: f.first.slice(0, 10), path: 'notes.txt' })).toBe(
      'uno\ndos',
    )
    expect(await run('git_diff', f.copy, { from: f.first, to: f.second })).toContain('+tres')
    expect(
      await run('git_blame', f.copy, { path: 'notes.txt', from_line: 3, to_line: 3 }),
    ).toContain(f.second.slice(0, 7))
    expect(await run('git_ls_files', f.copy, {})).toContain('notes.txt')
    expect(await run('git_log', f.copy, { added_or_removed: 'tres', detail: 'oneline' })).toContain(
      'segundo',
    )
    expect(await run('git_diff', f.copy, { from: 'origin/main~2', to: 'origin/main' })).toContain(
      '+tres',
    )
  })

  it('a signed commit is shown without calling gpg (log.showSignature in the clone)', async () => {
    expect(await run('git_log', f.copy, { rev: 'origin/signed', max_count: 1 })).toContain(
      'firmado',
    )
    expect(await run('git_show', f.copy, { rev: 'origin/signed' })).toContain('firmado')
  })

  it('a short hash resolves to the commit, never to a tag with that name', async () => {
    // El tag `<prefijo del primero>` apunta al segundo: `--disambiguate` mira objetos, no refs.
    const out = await run('git_show', f.copy, { rev: f.first.slice(0, 7), path: 'notes.txt' })
    expect(out).toBe('uno\ndos')
  })

  it('a gitlink is listed, and the diff ignores it instead of going after the submodule', async () => {
    expect(await run('git_ls_files', f.copy, { path: 'vendor' })).toBe('vendor/sub')
    expect(await run('git_diff', f.copy, { from: 'HEAD~1', detail: 'name-only' })).toBe(
      '(sin resultados)',
    )
  })
})

describe('git_*: the evasion table', () => {
  const REVS = [
    '--output=/tmp/x',
    '-Ocmd',
    '--end-of-options',
    'origin/main..otra',
    'origin/a...b',
    'origin/x.lock',
    'origin/x.',
    'origin/.x',
    '@{-1}',
    'HEAD@{1}',
    'HEAD:../x',
    '$(touch x)',
    'refs/pull/1/head',
    'upstream/main',
    'evil',
    'main',
    'HEAD~1000',
  ]
  it.each(REVS)('rev %s is refused before running git', (rev) => {
    expect(() => parseRev(rev)).toThrow()
  })

  const PATHS = [
    '../x',
    '/etc/passwd',
    ':(top)x',
    ':!x',
    '-x',
    '--output=x',
    'a/../b',
    'a/./b',
    'a\nb',
  ]
  it.each(PATHS)('path %j is refused', (path) => {
    expect(() => parsePath(path)).toThrow()
  })

  it('a tag or a ref outside HEAD/origin/<branch>/hash does not resolve through a tool', async () => {
    await expect(run('git_log', f.copy, { rev: 'evil' })).rejects.toThrow(/no es un rev permitido/)
    await expect(run('git_log', f.copy, { rev: 'origin/nope' })).rejects.toThrow(/no existe/)
  })

  it('a hash of another task branch, unpushed, or of a blob, does not resolve', async () => {
    await expect(run('git_show', f.copy, { rev: f.unpushed.slice(0, 10) })).rejects.toThrow(
      /no se llega desde HEAD ni desde una rama de origin/,
    )
    await expect(run('git_show', f.copy, { rev: f.unpushed })).rejects.toThrow(/no se llega/)
    await expect(run('git_show', f.copy, { rev: f.blob })).rejects.toThrow(/no es un commit/)
    // Uno de origin que HEAD no alcanza, sí.
    expect(
      await run('git_log', f.copy, {
        rev: (
          await run('git_log', f.copy, { rev: 'origin/signed', max_count: 1, detail: 'oneline' })
        ).split(' ')[0],
        max_count: 1,
      }),
    ).toContain('firmado')
  })

  it('git runs by its absolute system path; one the user can write is refused', () => {
    expect(systemGit()).toMatch(/^\/(usr\/)?bin\/git$|^\/usr\//)
    const fake = join(f.markers, 'git')
    writeFileSync(fake, '#!/bin/sh\n')
    chmodSync(fake, 0o755)
    expect(() => systemGit([fake])).toThrow(/git del sistema/)
  })

  it('the stderr that goes back to the model has no runner paths', () => {
    const text = `fatal: '/tmp/ia-flow/snapshots/x/a' no; see ${f.copy}/b and (/Users/someone/.ia-flow)`
    const out = scrubStderr(text, [f.copy])
    expect(out).toBe("fatal: '<ruta>' no; see <copia>/b and (<ruta>)")
    // Con espacios: la carpeta conocida entera, o lo que git cita entre comillas.
    expect(scrubStderr('at /Users/John Doe/x and /Users/John Doe', [], ['/Users/John Doe'])).toBe(
      'at <ruta> and <ruta>',
    )
    expect(scrubStderr("fatal: '/srv/My Repo/x' not found", [])).toBe("fatal: '<ruta>' not found")
    expect(scrubStderr('fetch file:///tmp/x failed', [])).toBe('fetch <ruta> failed')
  })

  it('the runner env does not reach git (GIT_DIR, GIT_CONFIG_PARAMETERS, GIT_SSH_COMMAND…)', async () => {
    const saved = { ...process.env }
    process.env.GIT_DIR = '/nonexistent'
    process.env.GIT_WORK_TREE = '/nonexistent'
    process.env.GIT_SSH_COMMAND = `touch ${join(f.markers, 'pager')}`
    process.env.GIT_CONFIG_PARAMETERS = `'core.pager'='touch ${join(f.markers, 'pager')}'`
    process.env.GIT_EXTERNAL_DIFF = join(f.markers, 'external')
    try {
      expect(await run('git_log', f.copy, { max_count: 1 })).toContain('submódulo')
      expect(await run('git_diff', f.copy, { from: f.first, to: f.second })).toContain('+tres')
    } finally {
      process.env = saved
    }
  })

  it('reads with the copy and its gitdir read-only: no index refresh, no locks, no writes', async () => {
    const gitdir = join(f.clone, '.git')
    const lock = (mode: number) => {
      for (const dir of [f.copy, gitdir, join(gitdir, 'worktrees', 'one')]) chmodSync(dir, mode)
    }
    lock(0o555)
    try {
      for (const [tool, input] of [
        ['git_log', {}],
        ['git_show', { rev: 'HEAD' }],
        ['git_diff', { from: 'HEAD~2' }],
        ['git_blame', { path: 'notes.txt', from_line: 1, to_line: 2 }],
        ['git_ls_files', {}],
      ] as const) {
        await expect(run(tool, f.copy, input)).resolves.toBeTruthy()
      }
    } finally {
      lock(0o755)
    }
  })

  it('a directory with no repo of its own does not climb to the one above', async () => {
    const plain = join(f.clone, 'plain')
    mkdirSync(plain, { recursive: true })
    await expect(run('git_log', plain, {})).rejects.toThrow()
  })

  it('a pathological -G is cut by the time limit, killing the process group', async () => {
    await expect(
      runGitRead(f.copy, ['log', '-G(a*)*b', '--end-of-options', 'HEAD'], { timeoutMs: 1 }),
    ).rejects.toThrow(/plazo/)
  })

  it('output past the limit is cut and says so', async () => {
    const out = await runGitRead(f.copy, ['log', '--end-of-options', 'HEAD'], { outputBytes: 10 })
    expect(out).toEqual({ stdout: expect.any(String), truncated: true })
    expect(out.stdout.length).toBeLessThanOrEqual(10)
  })
})

describe('git version', () => {
  it('needs 2.24 or more, and fails closed on what it does not understand', () => {
    expect(gitVersionOk('git version 2.24.0')).toBe(true)
    expect(gitVersionOk('git version 2.43.0 (Apple Git-1)')).toBe(true)
    expect(gitVersionOk('git version 3.0.0')).toBe(true)
    expect(gitVersionOk('git version 2.23.4')).toBe(false)
    expect(gitVersionOk('')).toBe(false)
  })
})
