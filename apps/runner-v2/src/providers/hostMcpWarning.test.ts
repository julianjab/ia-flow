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
