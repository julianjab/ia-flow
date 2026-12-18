import { describe, expect, it } from 'bun:test'
import { Action, Agent, ProviderRegistry } from '@ia-flow/agent-engine'
import type { SubagentRequest } from '@ia-flow/agent-engine-definitions'
import { z } from 'zod'
import {
  assertPhaseOneParent,
  droppedForPerson,
  SUBAGENT_BRIEF,
  sharedActions,
  subagentAgent,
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
    actionIds: ['read_board', 'run_agent'],
  },
  name: 'prd',
  description: 'Arma un PRD contra el código',
  agent: refiner,
  mcpServers: [MAPPED],
  where: 'acme (assistant) → prd',
  ...over,
})

const DISK = [action('fs_read', 'none'), action('fs_list', 'none'), action('fs_grep', 'none')]

const ids = (agent: Agent) =>
  (agent.definition.actions ?? []).map((entry) => ('action' in entry ? entry.action : entry).id)

const build = (mode: 'person' | 'task', over: Partial<SubagentRequest> = {}) =>
  subagentAgent({ request: request(over), mode, diskTools: DISK, maxToolRounds: 40, registry })

describe('subagentAgent', () => {
  it('for a person: only the read-only disk tools on the copy, no MCP, no own actions', () => {
    const agent = build('person')
    expect(ids(agent)).toEqual(['fs_read', 'fs_list', 'fs_grep'])
    expect(agent.definition.mcpServers).toBeUndefined()
    expect(agent.definition.tools).toBeUndefined()
  })

  it('inside a task: also its read-only actions the parent has, and the MCP mapped to the parent', () => {
    const agent = build('task')
    // read_any_issue no lo tiene el padre; run_agent nunca; los que escriben, nunca.
    expect(ids(agent)).toEqual(['fs_read', 'fs_list', 'fs_grep', 'read_board'])
    expect(agent.definition.mcpServers).toEqual([MAPPED])
    expect(sharedActions(request()).map((a) => ('action' in a ? a.action : a).id)).toEqual([
      'read_board',
    ])
  })

  it("runs on the parent's providers, not the referred one's, with the rounds capped", () => {
    const agent = build('person')
    expect(agent.definition.provider).toBeUndefined()
    expect(agent.definition.providers).toEqual([
      { id: 'fake', config: { model: 'p', maxToolRounds: 40 } },
    ])
    expect(agent.definition.providerConfig).toBeUndefined()
  })

  it('puts the brief before the prompt and drops onStart, injects and waits', () => {
    const agent = build('person')
    expect(agent.definition.prompt.startsWith(SUBAGENT_BRIEF)).toBe(true)
    expect(agent.definition.prompt.endsWith('Refiná {{task.title}}')).toBe(true)
    expect(agent.definition.onStart).toBeUndefined()
  })

  it('refuses disk tools that are not the read-only three', () => {
    expect(() =>
      subagentAgent({
        request: request(),
        mode: 'task',
        diskTools: [...DISK, action('fs_write', 'write').allowWrite()],
        maxToolRounds: 40,
        registry,
      }),
    ).toThrow(/sólo recibe fs_read/)
  })

  it('says what a person-mode subagent does not get', () => {
    expect(droppedForPerson(request())).toEqual([
      'MCP github-mcp',
      'bash_run',
      'post_comment',
      'read_board',
      'read_any_issue',
      'run_agent',
    ])
  })
})

describe('assertPhaseOneParent', () => {
  const parent = (providers: Array<{ id: string }>) => ({
    where: 'w',
    parent: { id: 'assistant', providers, actionIds: [] },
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
