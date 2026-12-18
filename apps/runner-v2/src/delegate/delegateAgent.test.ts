import { describe, expect, it } from 'bun:test'
import { Action, Agent, FunctionAction, ProviderRegistry } from '@ia-flow/agent-engine'
import { z } from 'zod'
import { parseDelegateOptions } from './DelegateOptions.js'
import { DELEGATE_BRIEF, type DelegateBuild, delegateAgent } from './delegateAgent.js'

const Free = z.object({}).passthrough()

/** Una action de mentira con su id y si escribe. */
function action(id: string, sideEffects: 'none' | 'write') {
  return new (class extends Action<typeof Free> {
    readonly description = id
    readonly input = Free
    override readonly sideEffects = sideEffects
    execute() {
      return id
    }
  })({ id })
}

const registry = new ProviderRegistry().register({
  id: 'fake',
  run: async () => ({ outcome: 'success' }),
})

/** El refiner como en un deploy: lee, escribe, corre bash y tiene un MCP que escribe. */
function refiner(over: Record<string, unknown> = {}) {
  return new Agent(
    {
      id: 'refiner',
      provider: 'fake',
      providerConfig: { model: 'm', maxToolRounds: 80 },
      prompt: 'Refiná {{task.title}}',
      actions: [
        action('fs_read', 'none'),
        action('bash_run', 'write').allowWrite(),
        action('post_comment', 'write').allowWrite(),
        action('figma_render', 'none'),
        action('update_issue_body', 'write').allowWrite(),
      ],
      mcpServers: [
        { id: 'github-mcp', config: { url: 'https://mcp.test/write' } },
        { id: 'figma-mcp', config: {} },
      ],
      onStart: new FunctionAction({ id: 'mark', fn: () => undefined }),
      ...over,
    },
    registry,
  )
}

const CATALOG = {
  'github-mcp-readonly': { id: 'github-mcp-readonly', config: { url: 'https://mcp.test/read' } },
}

function build(target: Record<string, unknown>, over: Partial<DelegateBuild> = {}) {
  const warnings: string[] = []
  const options = parseDelegateOptions(
    { agents: { refiner: { as: 'draft_prd', description: 'Arma un PRD técnico', ...target } } },
    'acme (codi)',
  )
  const made = () =>
    delegateAgent({
      agent: refiner(),
      target: options.agents.refiner as never,
      diskTools: [action('fs_read', 'none'), action('fs_list', 'none'), action('fs_grep', 'none')],
      mcpCatalog: CATALOG,
      maxToolRounds: options.maxToolRounds,
      registry,
      where: 'acme (codi) → refiner',
      warn: (line) => warnings.push(line),
      ...over,
    })
  return { made, warnings }
}

const MCP_OK = { 'github-mcp': 'github-mcp-readonly', 'figma-mcp': false }

describe('delegateAgent', () => {
  it('keeps only the read-only disk tools on the copy: never bash_run, writes or loose tools', () => {
    const agent = build({ mcp: MCP_OK }).made()
    expect((agent.definition.actions ?? []).map((a) => ('action' in a ? a.action : a).id)).toEqual([
      'fs_read',
      'fs_list',
      'fs_grep',
    ])
    expect(agent.definition.tools).toBeUndefined()
    expect(agent.definition.onStart).toBeUndefined()
  })

  it('keeps an own read-only action named in allowTools, and refuses one that writes or is not its own', () => {
    const agent = build({ mcp: MCP_OK, allowTools: ['figma_render'] }).made()
    expect(
      (agent.definition.actions ?? []).map((a) => ('action' in a ? a.action : a).id),
    ).toContain('figma_render')
    expect(() => build({ mcp: MCP_OK, allowTools: ['update_issue_body'] }).made()).toThrow(
      /no se le da a un delegado/,
    )
    expect(() => build({ mcp: MCP_OK, allowTools: ['bash_run'] }).made()).toThrow(
      /no se le da a un delegado/,
    )
    expect(() => build({ mcp: MCP_OK, allowTools: ['nope'] }).made()).toThrow(
      /no tiene la action "nope"/,
    )
  })

  it('refuses an own action in allowTools that writes, even if it is not on the never list', () => {
    const writes = action('touch_board', 'write').allowWrite()
    expect(() =>
      build(
        { mcp: MCP_OK, allowTools: ['touch_board'] },
        { agent: refiner({ actions: [writes] }) },
      ).made(),
    ).toThrow(/escribe/)
  })

  it('maps each MCP to its read variant or drops it; one not mapped does not load, naming agent and MCP', () => {
    const agent = build({ mcp: MCP_OK }).made()
    expect(agent.definition.mcpServers).toEqual([CATALOG['github-mcp-readonly']])
    expect(() => build({ mcp: { 'figma-mcp': false } }).made()).toThrow(
      /agente "refiner" declara el MCP "github-mcp"/,
    )
    expect(() => build({ mcp: { 'github-mcp': 'github-mcp', 'figma-mcp': false } }).made()).toThrow(
      /no puede mapearse a sí mismo/,
    )
  })

  it('a read variant the catalog does not have now is dropped with a warning', () => {
    const t = build(
      { mcp: { 'github-mcp': 'github-mcp-readonly', 'figma-mcp': false } },
      {
        mcpCatalog: {},
      },
    )
    expect(t.made().definition.mcpServers).toEqual([])
    expect(t.warnings[0]).toMatch(/github-mcp-readonly/)
  })

  it('caps the model rounds of each provider, and puts the delegation brief before the prompt', () => {
    const agent = build({ mcp: MCP_OK }).made()
    expect(agent.definition.providerConfig).toEqual({ model: 'm', maxToolRounds: 40 })
    expect(agent.definition.prompt.startsWith(DELEGATE_BRIEF)).toBe(true)
    expect(agent.definition.prompt.endsWith('Refiná {{task.title}}')).toBe(true)
    const many = refiner({
      provider: undefined,
      providerConfig: undefined,
      providers: [{ id: 'fake', config: { maxToolRounds: 10 } }, { id: 'fake' }],
    })
    const capped = build({ mcp: MCP_OK }, { agent: many }).made()
    expect(capped.definition.providers?.map((p) => p.config)).toEqual([
      { maxToolRounds: 10 },
      { maxToolRounds: 40 },
    ])
  })

  it('only delegates to an agent', () => {
    expect(() =>
      build({ mcp: MCP_OK }, { agent: new FunctionAction({ id: 'x', fn: () => 1 }) }).made(),
    ).toThrow(/no es un agente/)
  })
})

describe('parseDelegateOptions', () => {
  it('fills the defaults, and refuses a bad tool name or two agents with the same name', () => {
    const options = parseDelegateOptions(
      { agents: { refiner: { as: 'draft_prd', description: 'Arma un PRD técnico' } } },
      'w',
    )
    expect(options).toMatchObject({ maxConcurrent: 2, timeoutMinutes: 20, maxToolRounds: 40 })
    expect(options.agents.refiner).toMatchObject({ mcp: {}, allowTools: [] })
    expect(() =>
      parseDelegateOptions(
        { agents: { r: { as: 'Draft PRD', description: 'Arma un PRD técnico' } } },
        'w',
      ),
    ).toThrow(/nombre de tool/)
    expect(() =>
      parseDelegateOptions(
        {
          agents: {
            a: { as: 'draft', description: 'Arma un PRD técnico' },
            b: { as: 'draft', description: 'Arma otra cosa distinta' },
          },
        },
        'w',
      ),
    ).toThrow(/mismo `as`/)
    expect(() => parseDelegateOptions({}, 'w')).toThrow()
  })
})
