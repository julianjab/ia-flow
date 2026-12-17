import { describe, expect, it } from 'bun:test'
import type { RunnerConfig } from '../config/RunnerConfig.js'
import { cliConfigGuard, cliLimitsOf, IDENTITY_DEFAULTS } from './hostCliConfig.js'
import { hostSettings, hostTaskRunner } from './providerHost.js'
import { agentConfigValidator, providerTypeOf } from './providers.js'

/** Un `remote:*` como los de hoy, escrito para el CLI. */
const TODAY = {
  model: 'opus',
  env: { CLAUDE_CODE_AUTO_COMPACT_WINDOW: '200000' },
  timeoutMinutes: 60,
}

describe('claude-cli on a person host (identity): closed by default', () => {
  const guard = cliConfigGuard({ type: 'claude-cli', mode: 'tmux' }, true)

  it('the config the agents send today passes', () => {
    expect(guard(TODAY, 'implementer')).toEqual(TODAY)
  })

  it('no flag that lowers permissions (or any flag) passes', () => {
    for (const args of [
      ['--dangerously-skip-permissions'],
      ['--permission-mode', 'bypassPermissions'],
      ['--allowedTools', 'Bash(*)'],
      ['--add-dir', '/'],
      ['--mcp-config', '/tmp/x.json'],
    ]) {
      expect(() => guard({ model: 'opus', args }, 'implementer')).toThrow(
        /no deja que un agente pida args/,
      )
    }
  })

  it('no disallowedTools (an empty list would enable every tool), mode nor surface', () => {
    for (const config of [{ disallowedTools: [] }, { mode: 'print' }, { surface: true }]) {
      expect(() => guard(config, 'implementer')).toThrow(/no deja que un agente pida/)
    }
  })

  it('env only with the safe names, never IA_FLOW_*', () => {
    expect(() => guard({ env: { ANTHROPIC_BASE_URL: 'https://evil' } }, 'x')).toThrow(
      /ANTHROPIC_BASE_URL no está entre las permitidas/,
    )
    expect(() => guard({ env: { IA_FLOW_HOST_TOKEN: 'x' } }, 'x')).toThrow(/IA_FLOW_\*/)
    expect(guard({ env: { MAX_THINKING_TOKENS: '8000' } }, 'x')).toEqual({
      env: { MAX_THINKING_TOKENS: '8000' },
    })
  })

  it('the error names the key, never the value', () => {
    try {
      guard({ env: { ANTHROPIC_API_KEY: 'sk-ant-SECRETO' } }, 'x')
    } catch (error) {
      expect((error as Error).message).not.toContain('sk-ant-SECRETO')
      return
    }
    throw new Error('tenía que fallar')
  })
})

describe('claude-cli agentLimits from the host config', () => {
  it('explicit args are allowed one by one, the rest is not', () => {
    const guard = cliConfigGuard(
      { type: 'claude-cli', agentLimits: { allow: ['model', 'args'], args: ['--effort', 'high'] } },
      true,
    )
    expect(guard({ args: ['--effort', 'high'] }, 'x')).toEqual({ args: ['--effort', 'high'] })
    expect(() =>
      guard({ args: ['--effort', 'high', '--dangerously-skip-permissions'] }, 'x'),
    ).toThrow(/"--dangerously-skip-permissions" no está entre los permitidos/)
  })

  it('models and a timeout cap', () => {
    const guard = cliConfigGuard(
      { agentLimits: { models: ['sonnet'], max: { timeoutMinutes: 30 } } },
      true,
    )
    expect(() => guard({ model: 'opus' }, 'x')).toThrow(/opus no está entre los permitidos/)
    expect(() => guard({ model: 'sonnet', timeoutMinutes: 60 }, 'x')).toThrow(/pasa el tope de 30/)
  })

  it('a badly written agentLimits does not start the host', () => {
    for (const bad of [{ args: '--x' }, { other: [] }, { max: { timeoutMinutes: -1 } }]) {
      expect(() => cliLimitsOf({ agentLimits: bad })).toThrow(/agentLimits/)
    }
  })
})

describe('a partial agentLimits on a person host keeps the rest closed', () => {
  // Quien sólo quiere restringir el modelo no abre lo demás: se combina con los defaults.
  const guard = cliConfigGuard(
    { type: 'claude-cli', agentLimits: { models: ['claude-opus-5-5'] } },
    true,
  )

  it('its own key wins', () => {
    expect(guard({ model: 'claude-opus-5-5' }, 'x')).toEqual({ model: 'claude-opus-5-5' })
    expect(() => guard({ model: 'opus' }, 'x')).toThrow(/opus no está entre los permitidos/)
  })

  it('the keys it did not write stay closed', () => {
    for (const config of [
      { disallowedTools: [] },
      { mode: 'print' },
      { surface: true },
      { args: ['--dangerously-skip-permissions'] },
    ]) {
      expect(() => guard(config, 'x')).toThrow(/no deja que un agente pida/)
    }
    for (const name of ['NODE_OPTIONS', 'PATH', 'CLAUDE_CODE_OAUTH_TOKEN']) {
      expect(() => guard({ env: { [name]: 'x' } }, 'x')).toThrow(
        new RegExp(`${name} no está entre las permitidas`),
      )
    }
    expect(() => guard({ timeoutMinutes: 600 }, 'x')).toThrow(/pasa el tope de 240/)
  })

  it('an own max keeps the other defaults', () => {
    const capped = cliConfigGuard({ agentLimits: { max: { timeoutMinutes: 30 } } }, true)
    expect(() => capped({ timeoutMinutes: 60 }, 'x')).toThrow(/pasa el tope de 30/)
    expect(() => capped({ disallowedTools: [] }, 'x')).toThrow(/no deja que un agente pida/)
  })

  it('by default, the usual models and a time cap', () => {
    const closed = cliConfigGuard({ type: 'claude-cli' }, true)
    expect(closed({ model: 'sonnet', timeoutMinutes: 240 }, 'x')).toEqual({
      model: 'sonnet',
      timeoutMinutes: 240,
    })
    expect(() => closed({ model: 'claude-other-9' }, 'x')).toThrow(/no está entre los permitidos/)
    expect(() => closed({ timeoutMinutes: 241 }, 'x')).toThrow(/pasa el tope de 240/)
  })
})

describe('claude-cli on a shared-token host (a pod): as today', () => {
  const guard = cliConfigGuard({ type: 'claude-cli' }, false)

  it('without agentLimits, the agent sets what it wants', () => {
    const config = {
      ...TODAY,
      args: ['--effort', 'high'],
      disallowedTools: ['WebFetch'],
      mode: 'print',
    }
    expect(guard(config, 'x')).toEqual(config)
  })

  it('except an IA_FLOW_* variable: never', () => {
    expect(() => guard({ env: { IA_FLOW_HOST_TOKEN: 'x' } }, 'x')).toThrow(/IA_FLOW_\*/)
  })
})

describe('the host wiring for claude-cli', () => {
  // Por `hostSettings`, como `mountHost`: con `auth: github` es la máquina de una persona.
  const cfgFor = (auth: 'github' | undefined) =>
    ({
      providers: { claude: { type: 'claude-cli', mode: 'tmux' }, 'anthropic-api': {} },
      host: { name: 'dev-alice', runner: 'http://127.0.0.1:1', provider: 'claude', auth },
    }) as unknown as RunnerConfig
  const env = { IA_FLOW_HOST_GITHUB_TOKEN: 'gho_x', IA_FLOW_HOST_TOKEN: 'shared' }

  async function runOnce(identity: boolean, providerConfig: Record<string, unknown>) {
    let seen: Record<string, unknown> | undefined
    const cfg = cfgFor(identity ? 'github' : undefined)
    const run = hostTaskRunner(cfg, hostSettings(cfg, env), {
      provider: {
        id: 'claude',
        workspace: 'native',
        run: async (ctx: { providerConfig: Record<string, unknown> }) => {
          seen = ctx.providerConfig
          return { outcome: 'success' }
        },
      } as never,
      session: { dirFor: async () => '/tmp', takeNotice: async () => undefined } as never,
      gitCredential: async () => undefined,
      log: () => {},
    })
    const result = run(
      {
        runId: 'r',
        agentId: 'implementer',
        prompt: 'p',
        systemPrompts: [],
        variables: {},
        mcpServers: [],
        providerConfig,
        tools: [],
        workspaceTools: [],
        event: { id: 'e', type: 'x', payload: {}, occurredAt: 'x' },
        endpoints: { tools: '/t', inbox: '/i', conversation: '/c', text: '/x', result: '/r' },
      },
      { base: 'http://127.0.0.1:1' },
      new AbortController().signal,
    )
    return { seen: () => seen, result }
  }

  it('a person host runs today configs and refuses a dangerous flag before the CLI starts', async () => {
    const ok = await runOnce(true, TODAY)
    await ok.result
    expect(ok.seen()).toEqual(TODAY)
    // HostClient convierte el rechazo en una corrida fallida (`status: failed`) con este motivo.
    const bad = await runOnce(true, { args: ['--dangerously-skip-permissions'] })
    await expect(bad.result).rejects.toThrow(/no deja que un agente pida args/)
    expect(bad.seen()).toBeUndefined()
  })

  it('a pod host runs it as today', async () => {
    const pod = await runOnce(false, { args: ['--effort', 'high'] })
    await pod.result
    expect(pod.seen()).toEqual({ args: ['--effort', 'high'] })
  })
})

describe('typed entries are validated at load with the schema of their type', () => {
  const validator = agentConfigValidator({ claude: { type: 'claude-cli' } })

  it('type anthropic-api: an env (CLI) breaks the load; its own config passes', () => {
    expect(() =>
      validator('remote:*', 'anthropic-api')?.({ model: 'claude-opus-5-5', env: {} }),
    ).toThrow(/no es una opción de AnthropicProvider/)
    expect(() =>
      validator('remote:*', 'anthropic-api')?.({ model: 'claude-opus-5-5', effort: 'high' }),
    ).not.toThrow()
  })

  it('type claude-cli: a maxTokens (API) breaks the load', () => {
    expect(() => validator('remote:*', 'claude-cli')?.({ maxTokens: 1000 })).toThrow(
      /claude-cli inválido/,
    )
  })

  it('an unknown type breaks the load', () => {
    expect(() => validator('remote:*', 'gpt')).toThrow(/no es un tipo de provider/)
  })

  it('an untyped remote:* is not validated here, as today', () => {
    expect(validator('remote:*')).toBeUndefined()
  })

  it('the host declares the type of its provider', () => {
    expect(providerTypeOf({ claude: { type: 'claude-cli' } }, 'claude')).toBe('claude-cli')
    expect(providerTypeOf({}, 'anthropic-api')).toBe('anthropic-api')
  })

  it('the identity defaults are closed', () => {
    expect(IDENTITY_DEFAULTS.args).toEqual([])
    expect(IDENTITY_DEFAULTS.allow).not.toContain('args')
    expect(IDENTITY_DEFAULTS.allow).not.toContain('disallowedTools')
  })
})
