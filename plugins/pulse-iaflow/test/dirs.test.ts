/**
 * «⤓ Aquí» abre la sesión en el checkout del repo de la card y no en `claim_cwd` (pulse-term T685):
 * de dónde sale la carpeta, cuándo Claude Code ya confía en ella y qué acción arma la fila.
 */
import { afterEach, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { DEFAULTS } from '../src/config.js'
import { ClaimDirs, trust } from '../src/daemon/claim-dirs.js'
import { buildCards, type Card } from '../src/model/cards.js'
import type { Pane } from '../src/pulse/custodia.js'
import { checkoutsOf, dirFor, repoOfRemote, trusted, workDirsOf } from '../src/pulse/dirs.js'
import { BIN, type Ctx, claimSpawn } from '../src/view/rows.js'
import { detail, inbox, NOW, tasks } from './fixtures.js'

const git = (path: string, url: string, extra: Record<string, unknown> = {}) => ({
  path,
  remotes: [['origin', url]],
  worktree: false,
  at: 1,
  ...extra,
})

const pane = (id: string, gits: unknown[], owner = 'claude-code'): Pane => ({
  id,
  owners: { [owner]: { meta: { git: gits } } },
})

describe('el repo de un remote', () => {
  test('https, ssh y git@, con o sin .git', () => {
    expect(repoOfRemote('https://github.com/la-haus/subscriptions.git')).toBe(
      'la-haus/subscriptions',
    )
    expect(repoOfRemote('https://x-access-token@github.com/la-haus/subscriptions')).toBe(
      'la-haus/subscriptions',
    )
    expect(repoOfRemote('git@github.com:la-haus/subscriptions.git')).toBe('la-haus/subscriptions')
    expect(repoOfRemote('ssh://git@github.com/la-haus/ia-flow.git')).toBe('la-haus/ia-flow')
  })

  test('lo que no es de GitHub no cuenta', () => {
    expect(repoOfRemote('https://gitlab.com/a/b.git')).toBeNull()
    expect(repoOfRemote('/tmp/repo')).toBeNull()
  })
})

describe('los checkouts de los paneles', () => {
  test('el de una sesión en el repo, no el de un worktree', () => {
    const panes = [
      pane('pulse-1', [
        git('/dev/subs-wt', 'git@github.com:la-haus/subscriptions.git', { worktree: true }),
      ]),
      pane('pulse-2', [git('/dev/subscriptions/', 'git@github.com:la-haus/subscriptions.git')]),
    ]
    expect(checkoutsOf(panes)).toEqual({ 'la-haus/subscriptions': '/dev/subscriptions' })
  })

  test('de dos carpetas del mismo repo, la leída más tarde', () => {
    const panes = [
      pane('pulse-1', [git('/a/subs', 'https://github.com/la-haus/subscriptions', { at: 5 })]),
      pane('pulse-2', [git('/b/subs', 'https://github.com/la-haus/subscriptions', { at: 9 })]),
    ]
    expect(checkoutsOf(panes)['la-haus/subscriptions']).toBe('/b/subs')
  })

  test('sin origin vale el único remote de GitHub; con dos, ninguno', () => {
    const one = pane('pulse-1', [
      { path: '/r/one', remotes: [['upstream', 'https://github.com/a/one']], at: 1 },
    ])
    const two = pane('pulse-2', [
      {
        path: '/r/two',
        remotes: [
          ['a', 'https://github.com/a/two'],
          ['b', 'https://github.com/b/two'],
        ],
        at: 1,
      },
    ])
    expect(checkoutsOf([one, two])).toEqual({ 'a/one': '/r/one' })
  })
})

describe('de dónde sale la carpeta', () => {
  test('[github] work_dirs de la config de pulse-term', () => {
    const toml =
      '[gui]\nfont = "x"\n\n[github.work_dirs]\n"La-Haus/Subscriptions" = "/dev/subs"\n"a/b" = "rel"\n'
    expect(workDirsOf(toml)).toEqual({ 'la-haus/subscriptions': '/dev/subs' })
    expect(workDirsOf('no es [toml')).toEqual({})
  })

  test('primero lo que se ve, después lo recordado y después work_dirs', () => {
    const seen = { 'a/x': '/seen' }
    const remembered = { 'a/x': '/old', 'a/y': '/old-y' }
    const work = { 'a/z': '/work' }
    expect(dirFor('A/X', [seen, remembered, work])).toBe('/seen')
    expect(dirFor('a/y', [seen, remembered, work])).toBe('/old-y')
    expect(dirFor('a/z', [seen, remembered, work])).toBe('/work')
    expect(dirFor('a/w', [seen, remembered, work])).toBeNull()
  })
})

describe('la confianza de Claude Code', () => {
  let tmp = ''
  afterEach(() => tmp && rmSync(tmp, { recursive: true, force: true }))

  test('la carpeta o una de arriba', () => {
    const config = { projects: { '/dev': { hasTrustDialogAccepted: true }, '/x': {} } }
    expect(trusted(config, '/dev/subs')).toBe(true)
    expect(trusted(config, '/x/y')).toBe(false)
    expect(trusted({}, '/dev')).toBe(false)
  })

  test('trust la marca sin tocar lo demás y con los permisos del archivo', () => {
    tmp = mkdtempSync(join(tmpdir(), 'iaflow-trust-'))
    const file = join(tmp, '.claude.json')
    writeFileSync(file, JSON.stringify({ numStartups: 3, projects: { '/a': { x: 1 } } }), {
      mode: 0o600,
    })
    expect(trust(file, '/dev/subs')).toBe(true)
    const after = JSON.parse(readFileSync(file, 'utf8'))
    expect(after.numStartups).toBe(3)
    expect(after.projects['/a']).toEqual({ x: 1 })
    expect(after.projects['/dev/subs'].hasTrustDialogAccepted).toBe(true)
    expect(statSync(file).mode & 0o777).toBe(0o600)
    // otra vez, o una de abajo: no escribe
    expect(trust(file, '/dev/subs')).toBe(false)
    expect(trust(file, '/dev/subs/app')).toBe(false)
  })
})

describe('la acción «⤓ Aquí»', () => {
  const card = (): Card => {
    const t = tasks()
    const cards = buildCards(t, inbox(), new Map(t.tasks.map((x) => [x.ref, detail(x.ref)])))
    return cards.find((c) => c.repo === 'la-haus/subscriptions') as Card
  }
  const ctx = (dirs?: Ctx['dirs']): Ctx => ({ now: NOW, cfg: DEFAULTS, explains: {}, dirs })

  test('en el checkout del repo si Claude confía en él', () => {
    const c = card()
    const s = claimSpawn(
      c,
      ctx({ 'la-haus/subscriptions': { dir: '/dev/subs', trusted: true } }),
      'n',
    )
    expect(s).toEqual({
      argv: ['claude', `/ai-development-flow:aiflow-orchestrate ${c.ref}`],
      cwd: '/dev/subs',
      name: 'n',
    })
  })

  test('sin confianza, por pulse-iaflow claim, que la marca antes', () => {
    const c = card()
    const s = claimSpawn(
      c,
      ctx({ 'la-haus/subscriptions': { dir: '/dev/subs', trusted: false } }),
      'n',
    )
    expect(s).toEqual({ argv: [BIN, 'claim', c.ref, '/dev/subs'], cwd: '/dev/subs', name: 'n' })
  })

  test('sin checkout conocido, claim_cwd de respaldo', () => {
    const c = card()
    expect(claimSpawn(c, ctx({}), 'n').cwd).toBe(DEFAULTS.claim_cwd)
    expect(claimSpawn(c, ctx(), 'n').cwd).toBe(DEFAULTS.claim_cwd)
  })
})

describe('ClaimDirs', () => {
  let tmp = ''
  afterEach(() => tmp && rmSync(tmp, { recursive: true, force: true }))

  test('recuerda lo visto, lee work_dirs y la confianza, y salta lo que no existe', () => {
    tmp = mkdtempSync(join(tmpdir(), 'iaflow-dirs-'))
    const subs = join(tmp, 'subs')
    const seller = join(tmp, 'seller')
    mkdirSync(subs)
    mkdirSync(seller)
    writeFileSync(
      join(tmp, '.claude.json'),
      JSON.stringify({ projects: { [subs]: { hasTrustDialogAccepted: true } } }),
    )
    const conf = join(tmp, 'config.toml')
    writeFileSync(
      conf,
      `[github.work_dirs]\n"la-haus/lh-seller" = "${seller}"\n"a/gone" = "${join(tmp, 'gone')}"\n`,
    )
    const env = { CLAUDE_CONFIG_DIR: tmp, PULSE_TERM_CONFIG: conf }
    const file = join(tmp, 'dirs.json')

    const d = new ClaimDirs(file, env)
    d.update([pane('pulse-1', [git(subs, 'git@github.com:la-haus/subscriptions.git')])])
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ 'la-haus/subscriptions': subs })

    // la sesión se cerró: lo recordado sigue valiendo, también tras reiniciar
    const again = new ClaimDirs(file, env)
    again.update([])
    expect(
      again.resolve(['la-haus/subscriptions', 'la-haus/lh-seller', 'a/gone', 'a/none']),
    ).toEqual({
      'la-haus/subscriptions': { dir: subs, trusted: true },
      'la-haus/lh-seller': { dir: seller, trusted: false },
    })
  })
})
