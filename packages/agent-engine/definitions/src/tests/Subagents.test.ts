import { Action, isAgent, type McpServerRef, ProviderRegistry } from '@ia-flow/agent-engine'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import type { SubagentRequest } from '../Catalogs.js'
import { DefinitionPipelineSource } from '../DefinitionSource.js'
import { MemorySource, pipelineDoc } from './memory.js'

const Free = z.object({}).passthrough()
const tool = (id: string) =>
  new (class extends Action<typeof Free> {
    readonly description = id
    readonly input = Free
    override readonly sideEffects = 'none' as const
    execute() {
      return id
    }
  })({ id })

const providers = new ProviderRegistry().register({
  id: 'fake',
  run: async () => ({ outcome: 'success' }),
})

const MCP: Record<string, McpServerRef> = {
  'github-mcp': { id: 'github-mcp', config: { url: 'write' } },
  'github-mcp-readonly': { id: 'github-mcp-readonly', config: { url: 'read' } },
}

const agentDoc = (doc: Record<string, unknown>) => ({
  path: `mem:agents/${doc.id}`,
  doc: { provider: 'fake', prompt: `soy ${doc.id}`, ...doc } as never,
})

/** Una fuente con un asistente (el padre, usado por una pipeline) y sus subagentes posibles. */
function build(assistant: Record<string, unknown>, others: Record<string, unknown>[] = []) {
  const requests: SubagentRequest[] = []
  const source = () =>
    new DefinitionPipelineSource(
      new MemorySource({
        id: 'acme',
        agents: [
          agentDoc({ id: 'assistant', mcpServers: ['github-mcp-readonly'], ...assistant }),
          agentDoc({ id: 'refiner', mcpServers: ['github-mcp'] }),
          agentDoc({ id: 'designer' }),
          ...others.map(agentDoc),
        ],
        pipelines: [
          pipelineDoc({ id: 'slack', on: ['slack.message'], do: [{ agent: 'assistant' }] }),
        ],
      }),
      {
        providers,
        mcpServers: MCP,
        actions: { read_board: tool('read_board') },
        subagents: (request) => {
          requests.push(request)
          return tool(request.name)
        },
      },
    )
  return { source, requests }
}

const PRD = {
  ref: 'refiner',
  description: 'Arma un PRD contra el código',
  brief: 'Sin issue: entregá el PRD.',
  mcp: { 'github-mcp': 'github-mcp-readonly' },
}

describe('agents: subagents of an agent', () => {
  it('gives the agent one tool per subagent, built by the app with the referred agent adjusted', () => {
    const { source, requests } = build({ actions: ['read_board'], agents: { prd: PRD } })
    const assistant = source().list()[0]?.do[0]
    if (!assistant || !isAgent(assistant)) throw new Error('sin asistente')
    const names = (assistant.definition.actions ?? []).map((a) => ('action' in a ? a.action : a).id)
    expect(names).toEqual(['read_board', 'prd'])
    const [request] = requests
    expect(request).toMatchObject({
      sourceId: 'acme',
      name: 'prd',
      description: 'Arma un PRD contra el código',
      parent: { id: 'assistant', providers: [{ id: 'fake' }], actionIds: ['read_board'] },
      mcpServers: [MCP['github-mcp-readonly']],
    })
    expect(request?.agent.id).toBe('refiner')
    expect(request?.agent.definition.prompt.startsWith('Sin issue: entregá el PRD.')).toBe(true)
  })

  it('a MCP of the referred agent goes to false: the subagent runs without it', () => {
    const { source, requests } = build({
      agents: { prd: { ...PRD, mcp: { 'github-mcp': false } } },
    })
    source()
    expect(requests[0]?.mcpServers).toEqual([])
  })

  const broken =
    (assistant: Record<string, unknown>, others: Record<string, unknown>[] = []) =>
    () =>
      build(assistant, others).source()

  it('an unmapped MCP, or one mapped to a MCP the parent does not have, does not load, naming both', () => {
    expect(broken({ agents: { prd: { ...PRD, mcp: {} } } })).toThrow(
      /agente "refiner" declara el MCP "github-mcp"/,
    )
    expect(broken({ agents: { prd: { ...PRD, mcp: { 'github-mcp': 'github-mcp' } } } })).toThrow(
      /que el agente que lo llama no declara/,
    )
    expect(broken({ agents: { prd: { ...PRD, mcp: { ...PRD.mcp, nope: false } } } })).toThrow(
      /no declara nope/,
    )
  })

  it('refuses what the YAML can say wrong: no ref, itself, a missing agent, depth > 1, the same agent twice', () => {
    expect(broken({ agents: { prd: { description: 'Arma un PRD contra el código' } } })).toThrow(
      /falta ref/,
    )
    expect(broken({ agents: { myself: { ...PRD, ref: 'assistant', mcp: undefined } } })).toThrow(
      /sí mismo/,
    )
    expect(broken({ agents: { prd: { ...PRD, ref: 'nobody' } } })).toThrow(
      /no hay un agente "nobody"/,
    )
    expect(
      broken({ agents: { lead: { ref: 'lead', description: 'Delega en otro agente', mcp: {} } } }, [
        { id: 'lead', agents: { sub: { ref: 'designer', description: 'Propone una pantalla' } } },
      ]),
    ).toThrow(/profundidad 1/)
    expect(
      broken({ agents: { prd: PRD, prd2: { ...PRD, brief: 'otro brief más permisivo' } } }),
    ).toThrow(/ya es el subagente "prd"/)
  })

  it('refuses a name that is not a tool name or that is already an action, and from: claude (phase 2)', () => {
    expect(broken({ agents: { 'Draft PRD': PRD } })).toThrow(/nombre de un subagente/)
    expect(broken({ actions: ['read_board'], agents: { read_board: PRD } })).toThrow(
      /ya es una action del agente/,
    )
    expect(
      broken({ agents: { repo: { from: 'claude', description: 'Los agentes del repo' } } }),
    ).toThrow(/fase 2/)
  })

  it('without an app that runs subagents, an agent that declares them does not load', () => {
    const source = () =>
      new DefinitionPipelineSource(
        new MemorySource({
          id: 'acme',
          agents: [
            agentDoc({ id: 'assistant', agents: { prd: { ...PRD, mcp: undefined } } }),
            agentDoc({ id: 'refiner' }),
          ],
          pipelines: [pipelineDoc({ id: 'p', on: ['x'], do: [{ agent: 'assistant' }] })],
        }),
        { providers },
      )
    expect(source).toThrow(/esta app no corre subagentes/)
  })
})
