import { afterEach, describe, expect, it } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import {
  type ConfigSync,
  GitConfigSource,
  gitConfigFromEnv,
  needsRestart,
  syncEveryMs,
  watchGitConfig,
} from './gitConfigSource.js'

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function tmp(): string {
  const dir = mkdtempSync(join(tmpdir(), 'ia-flow-gitcfg-'))
  dirs.push(dir)
  return dir
}

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', args, {
    cwd,
    encoding: 'utf-8',
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
  }).trim()

/** Un repo "remoto" con la config en `infra/config` y otra carpeta al lado. */
function remote(): {
  dir: string
  write: (file: string, body: string) => void
  commit: (msg: string) => void
} {
  const dir = tmp()
  git(dir, 'init', '-q', '-b', 'main')
  git(dir, 'config', 'user.email', 't@t')
  git(dir, 'config', 'user.name', 't')
  const write = (file: string, body: string) => {
    mkdirSync(dirname(join(dir, file)), { recursive: true })
    writeFileSync(join(dir, file), body)
  }
  const commit = (msg: string) => {
    git(dir, 'add', '-A')
    git(dir, 'commit', '-q', '-m', msg)
  }
  write('infra/config/runner.yaml', 'sources: {}\n')
  write('infra/config/projects/p/agents/a.yaml', 'id: a\n')
  write('otro/README.md', 'nada que ver\n')
  commit('init')
  return { dir, write, commit }
}

describe('needsRestart', () => {
  it('asks to restart only for what the runner reads once', () => {
    expect(needsRestart(['projects/p/agents/a.yaml', 'projects/p/pipelines/x.yaml'])).toBe(false)
    expect(needsRestart(['runner.yaml'])).toBe(true)
    expect(needsRestart(['projects/p/project.yaml'])).toBe(true)
    expect(needsRestart(['projects/p/actions/x.ts'])).toBe(true)
    expect(needsRestart(['projects/p/repos/api.yaml'])).toBe(true)
  })
})

describe('gitConfigFromEnv', () => {
  it('reads the repo, folder and branch, with main by default', () => {
    expect(gitConfigFromEnv({}, '/home')).toBeUndefined()
    expect(
      gitConfigFromEnv({ IA_FLOW_CONFIG_REPO: 'acme/infra', IA_FLOW_CONFIG_PATH: 'cfg' }, '/home'),
    ).toEqual({ repo: 'acme/infra', path: 'cfg', ref: 'main', dir: '/home/config-src' })
  })

  it('syncs every minute unless told otherwise, never faster than 10 s', () => {
    expect(syncEveryMs({})).toBe(60_000)
    expect(syncEveryMs({ IA_FLOW_CONFIG_SYNC_SECONDS: '30' })).toBe(30_000)
    expect(syncEveryMs({ IA_FLOW_CONFIG_SYNC_SECONDS: '1' })).toBe(60_000)
  })
})

describe('GitConfigSource', () => {
  it('clones only the config folder and reports what changed in it', async () => {
    const origin = remote()
    const home = tmp()
    const source = new GitConfigSource({
      repo: `file://${origin.dir}`,
      path: '/infra/config/',
      ref: 'main',
      dir: join(home, 'config-src'),
    })
    await source.ensure()
    expect(source.configPath()).toBe(join(home, 'config-src', 'infra/config'))
    expect(existsSync(join(source.configPath(), 'runner.yaml'))).toBe(true)
    expect(existsSync(join(home, 'config-src', 'otro'))).toBe(false)

    expect(await source.sync()).toEqual({
      head: expect.any(String),
      changed: [],
      needsRestart: false,
    })

    origin.write('infra/config/projects/p/agents/a.yaml', 'id: a\nprompt: nuevo\n')
    origin.write('otro/README.md', 'cambió afuera\n')
    origin.commit('agent')
    const agent = await source.sync()
    expect(agent.changed).toEqual(['projects/p/agents/a.yaml'])
    expect(agent.needsRestart).toBe(false)
    expect(readFileSync(join(source.configPath(), 'projects/p/agents/a.yaml'), 'utf-8')).toContain(
      'nuevo',
    )

    origin.write('infra/config/runner.yaml', 'sources: { x: 1 }\n')
    origin.commit('runner')
    expect((await source.sync()).needsRestart).toBe(true)
  })

  it('keeps the remote branch as the truth over local edits', async () => {
    const origin = remote()
    const source = new GitConfigSource({
      repo: `file://${origin.dir}`,
      path: 'infra/config',
      ref: 'main',
      dir: join(tmp(), 'config-src'),
    })
    await source.ensure()
    writeFileSync(join(source.configPath(), 'runner.yaml'), 'editado a mano\n')
    await source.ensure()
    expect(readFileSync(join(source.configPath(), 'runner.yaml'), 'utf-8')).toBe('sources: {}\n')
  })

  it('sends the token as a header, never in the URL', async () => {
    const calls: string[][] = []
    const source = new GitConfigSource({
      repo: 'acme/infra',
      path: 'cfg',
      ref: 'main',
      dir: join(tmp(), 'nope'),
      token: async () => 'secreto',
      git: async (args) => {
        calls.push(args)
        return 'abc'
      },
    })
    await source.ensure()
    const clone = calls.find((args) => args.includes('clone')) as string[]
    expect(clone).toContain('https://github.com/acme/infra.git')
    expect(clone.join(' ')).not.toContain('secreto@')
    const header = clone[clone.indexOf('-c') + 1] as string
    expect(header).toBe(
      `http.extraHeader=Authorization: Basic ${Buffer.from('x-access-token:secreto').toString('base64')}`,
    )
  })
})

describe('watchGitConfig', () => {
  it('logs a change and asks to restart only when it is needed', async () => {
    const results: ConfigSync[] = [
      { head: 'a', changed: [], needsRestart: false },
      { head: 'b', changed: ['projects/p/agents/a.yaml'], needsRestart: false },
      { head: 'c', changed: ['runner.yaml'], needsRestart: true },
    ]
    const lines: string[] = []
    let restarts = 0
    const stop = watchGitConfig(
      {
        describe: () => 'acme/infra/cfg@main',
        sync: async () => results.shift() ?? (results[0] as ConfigSync),
      },
      { everyMs: 5, log: (line) => lines.push(line), onRestart: () => restarts++ },
    )
    await new Promise((resolve) => setTimeout(resolve, 60))
    stop()
    expect(lines.filter((line) => line.includes('cambió'))).toHaveLength(2)
    expect(restarts).toBe(1)
  })

  it('keeps the config it has when the remote cannot be reached', async () => {
    const lines: string[] = []
    const stop = watchGitConfig(
      {
        describe: () => 'acme/infra/cfg@main',
        sync: async () => Promise.reject(new Error('sin red')),
      },
      { everyMs: 5, log: (line) => lines.push(line), onRestart: () => {} },
    )
    await new Promise((resolve) => setTimeout(resolve, 30))
    stop()
    expect(lines[0]).toContain('no se pudo traer acme/infra/cfg@main: sin red')
  })
})
