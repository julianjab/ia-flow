import { describe, expect, it } from 'bun:test'
import { apiProviderConfig, DEFAULT_MODEL_ALIASES, modelAliasesOf } from './hostApiConfig.js'
import { apiConfigTranslator, providerTaskRunner } from './providerHost.js'

describe('apiProviderConfig', () => {
  it('translates a CLI alias and drops what only changes how the CLI is launched', () => {
    const { config, dropped, aliased } = apiProviderConfig({
      model: 'opus',
      env: { CLAUDE_CODE_AUTO_COMPACT_WINDOW: '200000' },
      timeoutMinutes: 60,
      mode: 'print',
      effort: 'high',
    })
    expect(config).toEqual({ model: DEFAULT_MODEL_ALIASES.opus, effort: 'high' })
    expect(dropped.sort()).toEqual(['env', 'mode', 'timeoutMinutes'])
    expect(aliased).toEqual({ from: 'opus', to: 'claude-opus-5-5' })
  })

  it('an API id goes through as is', () => {
    expect(apiProviderConfig({ model: 'claude-sonnet-5-5' }).config).toEqual({
      model: 'claude-sonnet-5-5',
    })
  })

  it('an unknown alias fails and says which there are', () => {
    expect(() => apiProviderConfig({ model: 'gpt' })).toThrow(/no es un id.*hay: opus, sonnet/)
  })

  it('args and disallowedTools with something fail: they change what the agent can do', () => {
    expect(() => apiProviderConfig({ model: 'opus', args: ['--permission-mode', 'x'] })).toThrow(
      /providerConfig.args: es del CLI/,
    )
    expect(() => apiProviderConfig({ disallowedTools: ['Bash'] })).toThrow(/disallowedTools/)
    // Vacíos no piden nada.
    expect(apiProviderConfig({ args: [], disallowedTools: [] }).config).toEqual({})
  })

  it('modelAliases from the config add to and override the defaults; a non-id fails', () => {
    expect(modelAliasesOf({ modelAliases: { haiku: 'claude-haiku-5-5' } })).toEqual({
      ...DEFAULT_MODEL_ALIASES,
      haiku: 'claude-haiku-5-5',
    })
    expect(() => modelAliasesOf({ modelAliases: { opus: 'opus-latest' } })).toThrow(/claude-/)
  })
})

describe('a host with the Messages API, end to end through providerTaskRunner', () => {
  it('the provider gets the translated config, and no env value reaches it or the log', async () => {
    const seen: Array<Record<string, unknown>> = []
    const logs: string[] = []
    const run = providerTaskRunner({
      provider: {
        id: 'anthropic-api',
        workspace: 'native',
        run: async (ctx: { providerConfig: Record<string, unknown> }) => {
          seen.push(ctx.providerConfig)
          return { outcome: 'success' }
        },
      } as never,
      session: { dirFor: async () => '/tmp', takeNotice: async () => undefined } as never,
      gitCredential: async () => undefined,
      log: (line) => logs.push(line),
      providerConfig: apiConfigTranslator({}, (line) => logs.push(line)),
    })
    const result = await run(
      {
        runId: 'r1',
        agentId: 'implementer',
        prompt: 'hacé la tarea',
        systemPrompts: [],
        variables: {},
        mcpServers: [],
        providerConfig: { model: 'sonnet', env: { SECRET_THING: 'valor-SECRETO' } },
        tools: [],
        workspaceTools: [],
        event: { id: 'e', type: 'issue.status_changed', payload: {}, occurredAt: 'x' },
        endpoints: { tools: '/t', inbox: '/i', conversation: '/c', text: '/x', result: '/r' },
      },
      { base: 'http://127.0.0.1:1' },
      new AbortController().signal,
    )
    expect(result).toMatchObject({ status: 'output' })
    expect(seen).toEqual([{ model: 'claude-sonnet-5-5' }])
    expect(
      logs.some((line) => /implementer: .*sonnet → claude-sonnet-5-5.*sin env/.test(line)),
    ).toBe(true)
    const everything = JSON.stringify(seen) + logs.join('\n')
    expect(everything).not.toContain('valor-SECRETO')
    expect(everything).not.toContain('SECRET_THING')
  })
})
