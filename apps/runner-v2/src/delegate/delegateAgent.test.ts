import { describe, expect, it } from 'bun:test'
import { Action, Agent, FunctionAction, ProviderRegistry } from '@ia-flow/agent-engine'
import { z } from 'zod'
import { parseDelegateOptions } from './DelegateOptions.js'
import { DELEGATE_BRIEF, type DelegateBuild, delegateAgent, droppedFrom } from './delegateAgent.js'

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

const registry = new ProviderRegistry()
  .register({ id: 'fake', run: async () => ({ outcome: 'success' }) })
  .register({ id: 'cli', workspace: 'native', run: async () => ({ outcome: 'success' }) })

/** El refiner como en un deploy: lee, escribe, corre bash, y tiene un MCP y una action que leen
 *  con la identidad del runner cualquier cosa. */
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
        action('read_any_issue', 'none'),
      ],
      mcpServers: [{ id: 'github-mcp-readonly', config: { url: 'https://mcp.test/read' } }],
      unavailableMcpServers: ['figma-mcp'],
      onStart: new FunctionAction({ id: 'mark', fn: () => undefined }),
      ...over,
    },
    registry,
  )
}

const DISK = [action('fs_read', 'none'), action('fs_list', 'none'), action('fs_grep', 'none')]

const build = (over: Partial<DelegateBuild> = {}) =>
  delegateAgent({
    agent: refiner(),
    diskTools: DISK,
    maxToolRounds: 40,
    registry,
    where: 'acme (codi) → refiner',
    ...over,
  })

const ids = (agent: Agent) =>
  (agent.definition.actions ?? []).map((entry) => ('action' in entry ? entry.action : entry).id)

describe('delegateAgent', () => {
  it('gets only the read-only disk tools on the copy: no own actions, tools, MCP or onStart', () => {
    const agent = build()
    expect(ids(agent)).toEqual(['fs_read', 'fs_list', 'fs_grep'])
    expect(agent.definition.mcpServers).toBeUndefined()
    expect(agent.definition.unavailableMcpServers).toEqual([])
    expect(agent.definition.tools).toBeUndefined()
    expect(agent.definition.onStart).toBeUndefined()
  })

  it('says what the agent declares and the delegate does not get', () => {
    expect(droppedFrom(refiner())).toEqual([
      'MCP github-mcp-readonly',
      'MCP figma-mcp',
      'bash_run',
      'post_comment',
      'read_any_issue',
    ])
  })

  it('refuses disk tools that are not the read-only three', () => {
    expect(() => build({ diskTools: [...DISK, action('fs_write', 'write').allowWrite()] })).toThrow(
      /sólo recibe fs_read/,
    )
    expect(() => build({ diskTools: [action('fs_read', 'write')] })).toThrow(/sólo recibe fs_read/)
  })

  it('only runs on providers of the runner: not one with native tools, not a remote host', () => {
    expect(() => build({ agent: refiner({ provider: 'cli' }) })).toThrow(/workspace nativo/)
    expect(() => build({ agent: refiner({ provider: 'remote:mac' }) })).toThrow(/host remoto/)
    expect(() =>
      build({
        agent: refiner({ provider: undefined, providers: [{ id: 'fake' }, { id: 'remote:*' }] }),
      }),
    ).toThrow(/host remoto/)
    expect(() => build({ agent: refiner({ provider: 'nope' }) })).toThrow(/no está: "nope"/)
  })

  it('caps the model rounds of each provider, and puts the delegation brief before the prompt', () => {
    const agent = build()
    expect(agent.definition.providerConfig).toEqual({ model: 'm', maxToolRounds: 40 })
    expect(agent.definition.prompt.startsWith(DELEGATE_BRIEF)).toBe(true)
    expect(agent.definition.prompt.endsWith('Refiná {{task.title}}')).toBe(true)
    const many = refiner({
      provider: undefined,
      providerConfig: undefined,
      providers: [{ id: 'fake', config: { maxToolRounds: 10 } }, { id: 'fake' }],
    })
    expect(build({ agent: many }).definition.providers?.map((p) => p.config)).toEqual([
      { maxToolRounds: 10 },
      { maxToolRounds: 40 },
    ])
  })

  it('only delegates to an agent', () => {
    expect(() => build({ agent: new FunctionAction({ id: 'x', fn: () => 1 }) })).toThrow(
      /no es un agente/,
    )
  })
})

describe('parseDelegateOptions', () => {
  it('fills the defaults, and refuses a bad tool name, two with the same name, or MCP/tools to lend', () => {
    const options = parseDelegateOptions(
      { agents: { refiner: { as: 'draft_prd', description: 'Arma un PRD técnico' } } },
      'w',
    )
    expect(options).toMatchObject({ maxConcurrent: 2, timeoutMinutes: 20, maxToolRounds: 40 })
    const one = (target: Record<string, unknown>) => () =>
      parseDelegateOptions(
        { agents: { r: { description: 'Arma un PRD técnico', ...target } } },
        'w',
      )
    expect(one({ as: 'Draft PRD' })).toThrow(/nombre de tool/)
    expect(one({ as: 'draft', mcp: { 'github-mcp': 'github-mcp-readonly' } })).toThrow()
    expect(one({ as: 'draft', allowTools: ['read_any_issue'] })).toThrow()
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
