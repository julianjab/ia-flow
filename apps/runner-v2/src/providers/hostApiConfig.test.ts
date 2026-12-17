import { describe, expect, it } from 'bun:test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseAnthropicAgentConfig } from '@ia-flow/provider-anthropic-api'
import type { RunnerConfig } from '../config/RunnerConfig.js'
import {
  apiConfigTranslator,
  apiProviderConfig,
  DEFAULT_MODEL_ALIASES,
  modelAliasesOf,
} from './hostApiConfig.js'
import { mountHost, providerTaskRunner } from './providerHost.js'

/** Un `remote:*` como los de hoy: escrito para el CLI. */
const CLI_REMOTE = {
  model: 'opus',
  env: { CLAUDE_CODE_AUTO_COMPACT_WINDOW: '200000' },
  timeoutMinutes: 60,
}

describe('apiProviderConfig', () => {
  it('translates a CLI alias and drops what only changes how the CLI is launched', () => {
    const { config, dropped, aliased } = apiProviderConfig({
      ...CLI_REMOTE,
      mode: 'print',
      effort: 'high',
    })
    expect(config).toEqual({ model: DEFAULT_MODEL_ALIASES.opus, effort: 'high' })
    expect(dropped.sort()).toEqual(['env', 'mode', 'timeoutMinutes'])
    expect(aliased).toEqual({ from: 'opus', to: 'claude-opus-5-5' })
  })

  it('the real parser of the Messages API rejected the CLI config, and takes the translated one', () => {
    expect(() => parseAnthropicAgentConfig(CLI_REMOTE)).toThrow(
      /no es una opción de AnthropicProvider/,
    )
    const { config } = apiProviderConfig(CLI_REMOTE)
    expect(parseAnthropicAgentConfig(config)).toEqual({ model: 'claude-opus-5-5' })
  })

  it('an API id goes through as is', () => {
    expect(apiProviderConfig({ model: 'claude-sonnet-5-5' }).config).toEqual({
      model: 'claude-sonnet-5-5',
    })
  })

  it('an unknown alias fails and says which there are; the prototype is not an alias', () => {
    expect(() => apiProviderConfig({ model: 'gpt' })).toThrow(/no es un id.*hay: opus, sonnet/)
    for (const model of ['constructor', 'toString', '__proto__', 'hasOwnProperty']) {
      expect(() => apiProviderConfig({ model })).toThrow(/no es un id/)
    }
  })

  it('args and disallowedTools with something fail: they change what the agent can do', () => {
    expect(() => apiProviderConfig({ model: 'opus', args: ['--permission-mode', 'x'] })).toThrow(
      /providerConfig.args: es del CLI/,
    )
    expect(() => apiProviderConfig({ disallowedTools: ['Bash'] })).toThrow(/disallowedTools/)
    expect(apiProviderConfig({ args: [], disallowedTools: [] }).config).toEqual({})
  })

  it('the agent systemPrompts add to the host ones, after them', () => {
    const { config } = apiProviderConfig(
      { systemPrompts: ['del agente'] },
      { hostSystemPrompts: ['del host'] },
    )
    expect(config.systemPrompts).toEqual(['del host', 'del agente'])
  })

  it('modelAliases from the config add to and override the defaults; a non-id fails', () => {
    expect(modelAliasesOf({ modelAliases: { haiku: 'claude-haiku-5-5' } })).toEqual({
      ...DEFAULT_MODEL_ALIASES,
      haiku: 'claude-haiku-5-5',
    })
    expect(() => modelAliasesOf({ modelAliases: { opus: 'opus-latest' } })).toThrow(/claude-/)
  })
})

describe('agentLimits: what an agent can ask of the host', () => {
  const translate = (raw: Record<string, unknown>, agentLimits: Record<string, unknown>) =>
    apiConfigTranslator({ agentLimits }, () => {})(raw, 'implementer')

  it('without agentLimits, the agent sets what it wants (as always)', () => {
    const raw = { model: 'opus', maxTokens: 128_000, maxToolRounds: 500, effort: 'max' }
    expect(apiConfigTranslator({}, () => {})(raw, 'x')).toEqual({
      ...raw,
      model: 'claude-opus-5-5',
    })
  })

  it('each numeric cap', () => {
    const caps = {
      maxTokens: 32_000,
      maxToolRounds: 200,
      thinkingBudgetTokens: 8_000,
      taskBudgetTokens: 100_000,
      maxToolResultChars: 50_000,
      maxRetries: 3,
      maxPauseTurnRetries: 2,
    }
    for (const [key, max] of Object.entries(caps)) {
      expect(() => translate({ [key]: max + 1 }, { max: { [key]: max } })).toThrow(
        new RegExp(`${key} ${max + 1} pasa el tope de ${max}`),
      )
      expect(translate({ [key]: max }, { max: { [key]: max } })).toEqual({ [key]: max })
    }
    // `thinking.budgetTokens` cuenta contra thinkingBudgetTokens.
    expect(() =>
      translate(
        { thinking: { type: 'enabled', budgetTokens: 9_000 } },
        { max: { thinkingBudgetTokens: 8_000 } },
      ),
    ).toThrow(/thinkingBudgetTokens 9000/)
  })

  it('models and effort: only the allowed ones (the model, already translated)', () => {
    const limits = { models: ['claude-sonnet-5-5'], effort: ['low', 'medium', 'high'] }
    expect(() => translate({ model: 'opus' }, limits)).toThrow(/claude-opus-5-5 no está entre/)
    expect(translate({ model: 'sonnet' }, limits)).toEqual({ model: 'claude-sonnet-5-5' })
    expect(() => translate({ effort: 'max' }, limits)).toThrow(/effort max no está entre/)
  })

  it('allow: a key not in the list fails', () => {
    expect(() => translate({ model: 'opus', systemPrompts: ['x'] }, { allow: ['model'] })).toThrow(
      /no deja que un agente pida systemPrompts/,
    )
    expect(translate({ model: 'opus' }, { allow: ['model'] })).toEqual({ model: 'claude-opus-5-5' })
  })

  it('a badly written agentLimits does not start the host', () => {
    for (const bad of [
      { max: { maxTokens: -1 } },
      { max: { nope: 1 } },
      { models: 'x' },
      { other: [] },
    ]) {
      expect(() => apiConfigTranslator({ agentLimits: bad }, () => {})).toThrow(/agentLimits/)
    }
  })
})

describe('the host wiring', () => {
  const cfgOf = (provider: string, providers: RunnerConfig['providers']) =>
    ({
      host: { name: 'laptop', runner: 'http://127.0.0.1:1', provider },
      providers,
    }) as RunnerConfig

  async function mount(provider: string, providers: RunnerConfig['providers']) {
    const saved = { ...process.env }
    Object.assign(process.env, {
      IA_FLOW_HOST_TOKEN: 'secreto',
      IA_FLOW_GITHUB_AUTH_MODE: 'static',
      GITHUB_TOKEN: 'gh',
    })
    try {
      return await mountHost(cfgOf(provider, providers), {
        workspaceDir: mkdtempSync(join(tmpdir(), 'host-api-')),
        log: () => {},
      })
    } finally {
      for (const name of Object.keys(process.env)) if (!(name in saved)) delete process.env[name]
      Object.assign(process.env, saved)
    }
  }

  it('mountHost with the Messages API translates; with claude-cli the config arrives untouched', async () => {
    const api = await mount('anthropic-api', { 'anthropic-api': {} })
    expect(api.adaptConfig?.(CLI_REMOTE, 'implementer')).toEqual({ model: 'claude-opus-5-5' })
    const cli = await mount('claude', { claude: { type: 'claude-cli', mode: 'print' } })
    expect(cli.adaptConfig).toBeUndefined()
  })

  it('end to end through providerTaskRunner: no env value reaches the provider or the log', async () => {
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
      log: (line: string) => logs.push(line),
      providerConfig: apiConfigTranslator({}, (line: string) => logs.push(line)),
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
