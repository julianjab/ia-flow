/** El cableado: lo que dice el entorno llega a los `git config` de los clones. La firma en sí se
 *  prueba en `@ia-flow/workspace`. */

import { afterEach, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ShellRunner } from '@ia-flow/workspace'
import { mountWorkspace } from './mountWorkspace.js'

const KEY = '/secrets/git-signing/id_ed25519'
const repo = { name: 'roomie', githubOwner: 'la-haus', githubRepo: 'roomie' }

const roots: string[] = []
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

function mount(env: Record<string, string | undefined>) {
  const root = mkdtempSync(join(tmpdir(), 'ia-flow-mount-workspace-'))
  roots.push(root)
  const calls: string[][] = []
  const shell: ShellRunner = {
    run: async (args) => {
      calls.push(args)
      return { stdout: '', stderr: '', exitCode: 0 }
    },
  }
  const lines: string[] = []
  const { workspace } = mountWorkspace({
    root,
    githubToken: async () => 'tok',
    log: (line) => lines.push(line),
    env,
    shell,
    exists: (path) => path === KEY,
  })
  const config = (key: string) =>
    calls.find((args) => args[1] === 'config' && args[2] === key)?.slice(3)
  return { root, workspace, lines, config }
}

describe('mountWorkspace', () => {
  it('pasa la identidad y la llave del entorno a los clones nuevos', async () => {
    const { workspace, lines, config } = mount({
      IA_FLOW_GIT_AUTHOR_NAME: 'ai-agents-lahaus',
      IA_FLOW_GIT_AUTHOR_EMAIL: 'ai-agents@lahaus.com',
      IA_FLOW_GIT_SIGNING_KEY: KEY,
    })

    await workspace.ensureLocalClone(repo)

    expect(config('user.name')).toEqual(['ai-agents-lahaus'])
    expect(config('user.email')).toEqual(['ai-agents@lahaus.com'])
    expect(config('gpg.format')).toEqual(['ssh'])
    expect(config('user.signingkey')).toEqual([KEY])
    expect(config('commit.gpgsign')).toEqual(['true'])
    expect(lines[0]).toBe(
      `[workspace] git: commits como ai-agents-lahaus <ai-agents@lahaus.com>, firmados con la llave SSH ${KEY}`,
    )
  })

  it('y a los que ya estaban clonados (el host que ya tenía roomie)', async () => {
    const { root, workspace, config } = mount({
      IA_FLOW_GIT_AUTHOR_NAME: 'ai-agents-lahaus',
      IA_FLOW_GIT_AUTHOR_EMAIL: 'ai-agents@lahaus.com',
      IA_FLOW_GIT_SIGNING_KEY: KEY,
    })
    mkdirSync(join(root, 'repos', 'la-haus', 'roomie', '.git'), { recursive: true })

    await workspace.ensureLocalClone(repo)

    expect(config('user.email')).toEqual(['ai-agents@lahaus.com'])
    expect(config('commit.gpgsign')).toEqual(['true'])
  })

  it('sin entorno: la identidad por defecto, sin firma, y lo dice al arrancar', async () => {
    const { workspace, lines, config } = mount({})

    await workspace.ensureLocalClone(repo)

    expect(config('user.email')).toEqual(['bot@ia-tools.local'])
    expect(config('commit.gpgsign')).toBeUndefined()
    expect(lines[0]).toStartWith('[workspace] git: commits con la identidad por defecto')
  })

  it('con la llave ausente lo avisa como warn', () => {
    const { lines } = mount({
      IA_FLOW_GIT_AUTHOR_EMAIL: 'ai-agents@lahaus.com',
      IA_FLOW_GIT_SIGNING_KEY: '/no/esta',
    })
    expect(lines[0]).toStartWith('[workspace warn] git:')
  })
})
