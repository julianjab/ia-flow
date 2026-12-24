import { describe, expect, it } from 'bun:test'
import { Action, Agent, Condition, ProviderRegistry } from '@ia-flow/agent-engine'
import type { SubagentRequest } from '@ia-flow/agent-engine-definitions'
import { z } from 'zod'
import {
  assertPhaseOneParent,
  inheritedActions,
  notInherited,
  SUBAGENT_BRIEF,
  subagentAgent,
  subagentLimits,
} from './subagentAgent.js'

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
  .register({ id: 'other', run: async () => ({ outcome: 'success' }) })
  .register({ id: 'cli', workspace: 'native', run: async () => ({ outcome: 'success' }) })

/** El refiner como en un deploy: lee, escribe, corre bash, con un MCP y acciones de lectura. */
const refiner = new Agent(
  {
    id: 'refiner',
    provider: 'other',
    providerConfig: { model: 'm', maxToolRounds: 80 },
    prompt: 'Refiná {{task.title}}',
    // Las de su fuente (un proyecto): no gatean al subagente.
    when: Condition.fromRows([{ field: 'scope.projectId', op: 'eq', value: 'acme' }]),
    whenText: { text: 'sólo tareas del proyecto acme' },
    actions: [
      action('fs_read', 'none'),
      action('bash_run', 'write').allowWrite(),
      action('post_comment', 'write').allowWrite(),
      action('read_board', 'none'),
      action('read_any_issue', 'none'),
      action('run_agent', 'none'),
    ],
    mcpServers: [{ id: 'github-mcp', config: {} }],
  },
  registry,
)

const MAPPED = { id: 'github-mcp-readonly', config: { url: 'read' } }

const request = (over: Partial<SubagentRequest> = {}): SubagentRequest => ({
  sourceId: 'acme',
  parent: {
    id: 'assistant',
    providers: [{ id: 'fake', config: { model: 'p', maxToolRounds: 100 } }],
    // Lo que tiene quien llama: lo único que el subagente puede heredar.
    actions: [
      action('read_board', 'none'),
      action('read_thread', 'none'),
      action('fs_read', 'none'),
      action('slack_post_message', 'write'),
      action('move_card', 'write').allowWrite(),
      action('bash_run', 'none'),
      action('run_agent', 'none'),
    ],
  },
  name: 'prd',
  description: 'Arma un PRD contra el código',
  agent: refiner,
  mcpServers: [MAPPED],
  writes: [],
  where: 'acme (assistant) → prd',
  ...over,
})

const DISK = [action('fs_read', 'none'), action('fs_list', 'none'), action('fs_grep', 'none')]

const ids = (agent: Agent) =>
  (agent.definition.actions ?? []).map((entry) => ('action' in entry ? entry.action : entry).id)

const build = (over: Partial<SubagentRequest> = {}) =>
  subagentAgent({ request: request(over), diskTools: DISK, maxToolRounds: 40, registry })

describe('subagentAgent', () => {
  it("inherits the parent's reads and MCP, never the referred agent's", () => {
    const agent = build()
    // read_any_issue y post_comment son del referido; lo que escribe, bash_run y run_agent, nunca.
    expect(ids(agent)).toEqual(['fs_read', 'fs_list', 'fs_grep', 'read_board', 'read_thread'])
    expect(agent.definition.mcpServers).toEqual([MAPPED])
    expect(agent.definition.tools).toBeUndefined()
    expect(inheritedActions(request()).map((a) => ('action' in a ? a.action : a).id)).toEqual([
      'read_board',
      'read_thread',
    ])
  })

  it('a parent with nothing to inherit gives only the disk tools, and no MCP', () => {
    const agent = build({ parent: { ...request().parent, actions: [] }, mcpServers: [] })
    expect(ids(agent)).toEqual(['fs_read', 'fs_list', 'fs_grep'])
    expect(agent.definition.mcpServers).toBeUndefined()
  })

  it("runs on the parent's providers, not the referred one's, with the rounds capped", () => {
    const agent = build()
    expect(agent.definition.provider).toBeUndefined()
    expect(agent.definition.providers).toEqual([
      { id: 'fake', config: { model: 'p', maxToolRounds: 40 } },
    ])
    expect(agent.definition.providerConfig).toBeUndefined()
  })

  it('puts the brief before the prompt and drops onStart, injects and waits', () => {
    const agent = build()
    expect(agent.definition.prompt.startsWith(SUBAGENT_BRIEF)).toBe(true)
    expect(agent.definition.prompt.endsWith('Refiná {{task.title}}')).toBe(true)
    expect(agent.definition.onStart).toBeUndefined()
  })

  it("drops the referred agent's conditions: it runs because it is called, not by the event", () => {
    const agent = build()
    expect(agent.definition.when).toBeUndefined()
    expect(agent.definition.whenText).toBeUndefined()
    expect(agent.when).toEqual([])
  })

  it('refuses disk tools that are not the read-only ones', () => {
    expect(() =>
      subagentAgent({
        request: request(),
        diskTools: [...DISK, action('fs_write', 'write').allowWrite()],
        maxToolRounds: 40,
        registry,
      }),
    ).toThrow(/sólo recibe las tools de disco de solo lectura/)
  })

  it('with writeTools: the parent disk tools are added, anything else is refused', () => {
    const agent = subagentAgent({
      request: request(),
      diskTools: DISK,
      writeTools: [action('fs_write', 'write').allowWrite()],
      maxToolRounds: 40,
      registry,
    })
    expect(ids(agent)).toContain('fs_write')
    expect(() =>
      subagentAgent({
        request: request(),
        diskTools: DISK,
        writeTools: [action('post_comment', 'write').allowWrite()],
        maxToolRounds: 40,
        registry,
      }),
    ).toThrow(/sólo escribe con fs_write o fs_edit/)
    expect(subagentLimits([])).toContain('No podés escribir')
    expect(subagentLimits(['fs_write'])).toContain(
      'Podés escribir en el worktree de la task con fs_write',
    )
  })

  it('says what it does not inherit from the parent', () => {
    expect(notInherited(request())).toEqual([
      'slack_post_message',
      'move_card',
      'bash_run',
      'run_agent',
    ])
  })
})

describe('assertPhaseOneParent', () => {
  const parent = (providers: Array<{ id: string }>) => ({
    where: 'w',
    parent: { id: 'assistant', providers, actions: [] },
  })
  it('a parent on the runner can have subagents; on a remote host or the CLI, not yet (phase 3)', () => {
    expect(() => assertPhaseOneParent(parent([{ id: 'fake' }]), new Set())).not.toThrow()
    expect(() => assertPhaseOneParent(parent([{ id: 'remote:mac' }]), new Set())).toThrow(/fase 3/)
    expect(() => assertPhaseOneParent(parent([{ id: 'remote:*' }]), new Set())).toThrow(/fase 3/)
    expect(() => assertPhaseOneParent(parent([{ id: 'claude' }]), new Set(['claude']))).toThrow(
      /workspace nativo/,
    )
    expect(() => assertPhaseOneParent(parent([{ id: 'cli' }]), new Set(), registry)).toThrow(
      /workspace nativo/,
    )
    expect(() => assertPhaseOneParent(parent([]), new Set())).toThrow(/no declara provider/)
  })
})
