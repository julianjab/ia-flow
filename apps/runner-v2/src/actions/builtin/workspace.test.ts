import { describe, expect, it } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createEvent, EventBus, type PipelineExecutionContext } from '@ia-flow/agent-engine'
import { type WorkspaceToolDeps, workspaceTool } from './workspace.js'

// Ninguno de estos casos llega a pedir el worktree: alcanza con una sesión que no se usa.
const deps = { session: {}, gitCredential: async () => undefined } as unknown as WorkspaceToolDeps

describe('bash_run: options.env', () => {
  it('acepta nombres exactos', () => {
    expect(() =>
      workspaceTool('bash_run', { env: ['SUSCRIPCION_API_KEY', 'SUSCRIPCION_API_URL_STG'] }, deps),
    ).not.toThrow()
  })

  it.each([
    ['*', 'no es un nombre'],
    ['SUSCRIPCION_API_*', 'no es un nombre'],
    ['PATH', 'reservada'],
    ['HOME', 'reservada'],
    ['GITHUB_TOKEN', 'reservada'],
    ['GIT_CONFIG_PARAMETERS', 'GIT_*'],
  ])('rechaza %j al armar la tool, con el motivo', (name, reason) => {
    expect(() => workspaceTool('bash_run', { env: [name] }, deps)).toThrow(reason)
  })

  it('no acepta un string suelto: es una lista de nombres', () => {
    expect(() => workspaceTool('bash_run', { env: 'SUSCRIPCION_API_KEY' }, deps)).toThrow(
      'options inválidas',
    )
  })
})

describe('bash_run: githubAuth, por el repo de la task (T212)', () => {
  /** Un worktree de mentira (un repo git vacío en el tmp) y la credencial que pide cada comando. */
  function bashWithAuth() {
    const dir = mkdtempSync(join(tmpdir(), 'ia-flow-bash-credential-'))
    execFileSync('git', ['init', '-q', dir])
    const asked: Array<{ owner: string; repo: string } | undefined> = []
    const session = { dirFor: async () => dir, takeNotice: async () => undefined }
    const bash = workspaceTool('bash_run', { githubAuth: true }, {
      session,
      gitCredential: async (repo?: { owner: string; repo: string }) => {
        asked.push(repo)
        return 'tok'
      },
    } as unknown as WorkspaceToolDeps)
    return { bash, asked }
  }
  const run = (payload: Record<string, unknown>): PipelineExecutionContext => ({
    event: createEvent('task.moved', payload),
    steps: {},
    bus: new EventBus(),
    pipelineId: 'test',
  })

  it('pide la credencial del repo de la task de la corrida', async () => {
    const { bash, asked } = bashWithAuth()
    // Un remote que no existe: git falla, pero antes pide la credencial.
    await bash.run(run({ owner: 'acme', repo: 'two' }), { command: 'git ls-remote nope' })
    expect(asked).toEqual([{ owner: 'acme', repo: 'two' }])
  })

  it('sin repo en el evento, la pide sin repo (la del runner)', async () => {
    const { bash, asked } = bashWithAuth()
    await bash.run(run({}), { command: 'git ls-remote nope' })
    expect(asked).toEqual([undefined])
  })
})
