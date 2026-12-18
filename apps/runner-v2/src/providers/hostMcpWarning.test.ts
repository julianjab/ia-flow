import { describe, expect, it } from 'vitest'
import { personalHostMcpWarning } from './hostMcpWarning.js'

const cli = { type: 'claude-cli', mode: 'tmux' }

describe('el aviso de un host de persona sin hostMcp', () => {
  it('avisa con identidad de GitHub, claude-cli y sin hostMcp', () => {
    expect(
      personalHostMcpWarning({
        host: { provider: 'claude', auth: 'github' },
        providers: { claude: cli },
      }),
    ).toMatch(/providers\.claude no tiene hostMcp: cada corrida carga todos los MCP/)
  })

  it('no avisa con hostMcp (también vacío), con el token compartido ni con otro provider', () => {
    expect(
      personalHostMcpWarning({
        host: { provider: 'claude', auth: 'github' },
        providers: { claude: { ...cli, hostMcp: [] } },
      }),
    ).toBeUndefined()
    expect(
      personalHostMcpWarning({ host: { provider: 'claude' }, providers: { claude: cli } }),
    ).toBeUndefined()
    expect(
      personalHostMcpWarning({
        host: { provider: 'anthropic-api', auth: 'github' },
        providers: { 'anthropic-api': {} },
      }),
    ).toBeUndefined()
  })
})

describe('cuándo hay que mirar la versión del CLI', () => {
  it('sólo con claude-cli y hostMcp', async () => {
    const { hostUsesHostMcp } = await import('./hostMcpWarning.js')
    const host = { provider: 'claude', auth: 'github' as const }
    expect(hostUsesHostMcp({ host, providers: { claude: { ...cli, hostMcp: [] } } })).toBe(true)
    expect(hostUsesHostMcp({ host, providers: { claude: cli } })).toBe(false)
    expect(hostUsesHostMcp({ host: {}, providers: { claude: { ...cli, hostMcp: [] } } })).toBe(
      false,
    )
  })
})

describe('la ruta del CLI para leer su versión', () => {
  it('busca un ejecutable en el PATH, sólo en carpetas absolutas', async () => {
    const { mkdtemp, writeFile, chmod } = await import('node:fs/promises')
    const { tmpdir } = await import('node:os')
    const { join } = await import('node:path')
    const { resolveBin } = await import('./hostMcpWarning.js')
    const dir = await mkdtemp(join(tmpdir(), 'bin-'))
    await writeFile(join(dir, 'claude'), '#!/bin/sh\necho 2.1.352\n')
    expect(resolveBin('claude', `relativo:${dir}`)).toBeUndefined()
    await chmod(join(dir, 'claude'), 0o755)
    expect(resolveBin('claude', `relativo:${dir}`)).toBe(join(dir, 'claude'))
    expect(resolveBin('claude', 'relativo')).toBeUndefined()
  })
})
