import { describe, expect, it } from 'bun:test'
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
