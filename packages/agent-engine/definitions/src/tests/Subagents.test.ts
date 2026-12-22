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

const writer = (id: string) =>
  new (class extends Action<typeof Free> {
    readonly description = id
    readonly input = Free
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
  'jira-mcp': { id: 'jira-mcp', config: { url: 'jira' } },
}

/** La variante de lectura de cada MCP: `github-mcp` → la readonly; `jira-mcp` no tiene. */
const READ_ONLY: Record<string, string> = {
  'github-mcp': 'github-mcp-readonly',
  'github-mcp-readonly': 'github-mcp-readonly',
}

const agentDoc = (doc: Record<string, unknown>) => ({
  path: `mem:agents/${doc.id}`,
  doc: { provider: 'fake', prompt: `soy ${doc.id}`, ...doc } as never,
})

/** Una fuente con un asistente (el padre, usado por una pipeline) y sus subagentes posibles. */
function build(
  assistant: Record<string, unknown>,
  others: Record<string, unknown>[] = [],
  on: string[] = ['slack.message'],
) {
  const requests: SubagentRequest[] = []
  const source = () =>
    new DefinitionPipelineSource(
      new MemorySource({
        id: 'acme',
        agents: [
          agentDoc({ id: 'assistant', mcpServers: ['github-mcp-readonly'], ...assistant }),
          agentDoc({ id: 'refiner', mcpServers: ['jira-mcp'], actions: ['read_thread'] }),
          agentDoc({ id: 'designer' }),
          ...others.map(agentDoc),
        ],
        pipelines: [pipelineDoc({ id: 'slack', on, do: [{ agent: 'assistant' }] })],
      }),
      {
        providers,
        mcpServers: MCP,
        readOnlyMcp: (id) => READ_ONLY[id],
        actions: {
          read_board: tool('read_board'),
          read_thread: tool('read_thread'),
          fs_write: writer('fs_write'),
          bash_run: writer('bash_run'),
          post_comment: writer('post_comment'),
        },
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
}

describe('agents: subagents of an agent', () => {
  it('gives the agent one tool per subagent: the prompt of the referred agent, the actions and MCP of the parent', () => {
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
      parent: { id: 'assistant', providers: [{ id: 'fake' }] },
      mcpServers: [MCP['github-mcp-readonly']],
    })
    // Las del padre, sin la tool del propio subagente; read_thread (del referido) no llega.
    expect(request?.parent.actions.map((a) => ('action' in a ? a.action : a).id)).toEqual([
      'read_board',
    ])
    expect(request?.agent.id).toBe('refiner')
    expect(request?.agent.definition.prompt.startsWith('Sin issue: entregá el PRD.')).toBe(true)
  })

  it('a MCP of the parent goes in its read-only variant; one without a variant does not reach the subagent', () => {
    const { source, requests } = build({
      mcpServers: ['github-mcp', 'jira-mcp'],
      agents: { prd: PRD },
    })
    source()
    expect(requests[0]?.mcpServers).toEqual([MCP['github-mcp-readonly']])
  })

  it('mcp: <id>: false takes a MCP of the parent away; withoutActions takes an action away', () => {
    const { source, requests } = build({
      actions: ['read_board'],
      agents: {
        prd: { ...PRD, mcp: { 'github-mcp-readonly': false }, withoutActions: ['read_board'] },
      },
    })
    source()
    expect(requests[0]?.mcpServers).toEqual([])
    expect(requests[0]?.parent.actions).toEqual([])
  })

  const broken =
    (assistant: Record<string, unknown>, others: Record<string, unknown>[] = []) =>
    () =>
      build(assistant, others).source()
  const broken2 = (assistant: Record<string, unknown>, on: string[]) => () =>
    build(assistant, [], on).source()

  it('mcp and withoutActions only name what the parent has: anything else does not load', () => {
    expect(broken({ agents: { prd: { ...PRD, mcp: { 'jira-mcp': false } } } })).toThrow(
      /mcp: el agente que lo llama no declara jira-mcp/,
    )
    expect(broken({ agents: { prd: { ...PRD, mcp: { 'jira-mcp': 'github-mcp' } } } })).toThrow()
    expect(
      broken({
        actions: ['read_board'],
        agents: { prd: { ...PRD, withoutActions: ['read_thread'] } },
      }),
    ).toThrow(/withoutActions nombra read_thread, que el agente que lo llama no tiene/)
  })

  it('without readOnlyMcp in the app, no MCP reaches a subagent', () => {
    const requests: SubagentRequest[] = []
    new DefinitionPipelineSource(
      new MemorySource({
        id: 'acme',
        agents: [
          agentDoc({ id: 'assistant', mcpServers: ['github-mcp-readonly'], agents: { prd: PRD } }),
          agentDoc({ id: 'refiner' }),
        ],
        pipelines: [pipelineDoc({ id: 'p', on: ['x'], do: [{ agent: 'assistant' }] })],
      }),
      {
        providers,
        mcpServers: MCP,
        subagents: (request) => {
          requests.push(request)
          return tool(request.name)
        },
      },
    ).list()
    expect(requests[0]?.mcpServers).toEqual([])
  })

  it('refuses what the YAML can say wrong: no ref, itself, a missing agent, depth > 1, the same agent twice', () => {
    expect(broken({ agents: { prd: { description: 'Arma un PRD contra el código' } } })).toThrow(
      /falta ref/,
    )
    expect(broken({ agents: { myself: { ...PRD, ref: 'assistant' } } })).toThrow(/sí mismo/)
    expect(broken({ agents: { prd: { ...PRD, ref: 'nobody' } } })).toThrow(
      /no hay un agente "nobody"/,
    )
    expect(
      broken({ agents: { lead: { ref: 'lead', description: 'Delega en otro agente' } } }, [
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

  it('allowWrite: the parent own disk tools, the same instances, outside a conversation', () => {
    const { source, requests } = build(
      {
        allowWrites: true,
        actions: ['read_board', 'fs_write', 'bash_run'],
        agents: { prd: { ...PRD, allowWrite: ['fs_write'] } },
      },
      [],
      ['item.status_changed'],
    )
    source()
    const ids = requests[0]?.writes.map((a) => ('action' in a ? a.action : a).id)
    expect(ids).toEqual(['fs_write'])
    expect(build({ agents: { prd: PRD } }, [], ['item.status_changed']).source).not.toThrow()
  })

  it('allowWrite: only disk tools the parent has, and never in a conversational parent', () => {
    const parent = { allowWrites: true, actions: ['fs_write', 'post_comment'] }
    const off = ['item.status_changed']
    expect(
      broken2({ ...parent, agents: { prd: { ...PRD, allowWrite: ['post_comment'] } } }, off),
    ).toThrow(/post_comment no es una tool de disco/)
    expect(
      broken2({ ...parent, agents: { prd: { ...PRD, allowWrite: ['fs_edit'] } } }, off),
    ).toThrow(/fs_edit, que el agente que lo llama no tiene/)
    // bash_run, todavía no: necesita un sandbox.
    expect(
      broken2(
        {
          allowWrites: true,
          actions: ['bash_run'],
          agents: { prd: { ...PRD, allowWrite: ['bash_run'] } },
        },
        off,
      ),
    ).toThrow(/bash_run todavía no: necesita contener los procesos/)
    // Una pipeline de Slack usa al padre: sus subagentes sólo leen.
    expect(
      broken2({ ...parent, agents: { prd: { ...PRD, allowWrite: ['fs_write'] } } }, [
        'slack.message',
      ]),
    ).toThrow(/recibe pedidos de personas \(la pipeline slack \(on: slack.message\)\)/)
  })

  it('without an app that runs subagents, an agent that declares them does not load', () => {
    const source = () =>
      new DefinitionPipelineSource(
        new MemorySource({
          id: 'acme',
          agents: [
            agentDoc({ id: 'assistant', agents: { prd: PRD } }),
            agentDoc({ id: 'refiner' }),
          ],
          pipelines: [pipelineDoc({ id: 'p', on: ['x'], do: [{ agent: 'assistant' }] })],
        }),
        { providers },
      )
    expect(source).toThrow(/esta app no corre subagentes/)
  })
})

describe('agents: a ref to an agent of another source (<source>/<agent>)', () => {
  /** La fuente de un proyecto: su refiner tiene system prompts de la fuente y sus propias actions,
   *  MCP y condiciones, que un padre de otra fuente no hereda. */
  const project = () =>
    new MemorySource({
      id: 'acme-ai-flow',
      source: {
        path: 'mem:acme/source',
        doc: { systemPrompts: [{ id: 'house', text: 'las reglas del proyecto' }] },
      },
      agents: [
        agentDoc({
          id: 'refiner',
          prompt: 'soy el refiner del proyecto',
          systemPrompts: [{ id: 'house' }, { text: 'lo del refiner' }],
          mcpServers: ['jira-mcp'],
          actions: ['read_thread'],
          when: [{ field: 'scope.projectId', op: 'eq', value: 'acme-ai-flow' }],
          exits: { done: { description: 'Terminé el PRD' } },
        }),
        agentDoc({
          id: 'lead',
          agents: { sub: { ref: 'refiner', description: 'Un PRD del repo' } },
        }),
      ],
      pipelines: [],
    })

  /** Una fuente global con un asistente (el padre) y las fuentes de la app por id. */
  function global(assistant: Record<string, unknown>, others = { 'acme-ai-flow': project() }) {
    const requests: SubagentRequest[] = []
    const directory: Record<string, MemorySource> = others
    const make = () =>
      new DefinitionPipelineSource(
        new MemorySource({
          id: 'runner',
          agents: [
            agentDoc({ id: 'assistant', mcpServers: ['github-mcp-readonly'], ...assistant }),
            agentDoc({ id: 'refiner', prompt: 'soy el refiner global' }),
          ],
          pipelines: [
            pipelineDoc({ id: 'slack', on: ['slack.message'], do: [{ agent: 'assistant' }] }),
          ],
        }),
        {
          providers,
          mcpServers: MCP,
          readOnlyMcp: (id) => READ_ONLY[id],
          actions: { read_board: tool('read_board'), read_thread: tool('read_thread') },
          sources: { ids: () => ['runner', ...Object.keys(directory)], get: (id) => directory[id] },
          subagents: (request) => {
            requests.push(request)
            return tool(request.name)
          },
        },
      )
    return { make, requests }
  }

  const CROSS = {
    ref: 'acme-ai-flow/refiner',
    description: 'Arma un PRD contra el código del proyecto',
    brief: 'Sin issue: entregá el PRD.',
  }

  it('a ref without / stays in the same source, as before', () => {
    const { make, requests } = global({ agents: { prd: { ...CROSS, ref: 'refiner' } } })
    make().list()
    expect(requests[0]?.agent.definition.prompt).toBe(
      'Sin issue: entregá el PRD.\n\nsoy el refiner global',
    )
  })

  it('mounts: the prompt, brief, exits and systemPrompts of the ref resolve against ITS source', () => {
    const { make, requests } = global({ actions: ['read_board'], agents: { prd: CROSS } })
    make().list()
    const [request] = requests
    expect(request?.sourceId).toBe('runner')
    expect(request?.agent.id).toBe('refiner')
    expect(request?.agent.definition.prompt).toBe(
      'Sin issue: entregá el PRD.\n\nsoy el refiner del proyecto',
    )
    // Los de la fuente del proyecto, más los suyos con su `{ id: house }` resuelto allá (como un
    // ref local: los de la fuente van primero).
    expect(request?.agent.definition.systemPrompts?.map((ref) => ref.text)).toEqual([
      'las reglas del proyecto',
      'las reglas del proyecto',
      'lo del refiner',
    ])
    expect(Object.keys(request?.agent.definition.routes ?? {})).toContain('done')
  })

  it('inherits nothing from the ref: actions and MCP come from the parent', () => {
    const { make, requests } = global({ actions: ['read_board'], agents: { prd: CROSS } })
    make().list()
    const [request] = requests
    expect(request?.parent).toMatchObject({ id: 'assistant', providers: [{ id: 'fake' }] })
    // read_thread y jira-mcp son del refiner del proyecto: no llegan.
    expect(request?.parent.actions.map((a) => ('action' in a ? a.action : a).id)).toEqual([
      'read_board',
    ])
    expect(request?.mcpServers).toEqual([MCP['github-mcp-readonly']])
  })

  it('a project can point to another project, and to the global source by its id', () => {
    const requests: SubagentRequest[] = []
    const other = new MemorySource({
      id: 'beta',
      agents: [
        agentDoc({ id: 'asker', agents: { prd: { ...CROSS } } }),
        agentDoc({
          id: 'asker2',
          agents: { prd: { ref: 'runner/helper', description: 'Uno de la fuente global' } },
        }),
      ],
      pipelines: [
        pipelineDoc({ id: 'p', on: ['x'], do: [{ agent: 'asker' }, { agent: 'asker2' }] }),
      ],
    })
    const runner = new MemorySource({
      id: 'runner',
      agents: [agentDoc({ id: 'helper' })],
      pipelines: [],
    })
    const directory: Record<string, MemorySource> = {
      runner,
      beta: other,
      'acme-ai-flow': project(),
    }
    new DefinitionPipelineSource(other, {
      providers,
      actions: { read_thread: tool('read_thread') },
      sources: { ids: () => Object.keys(directory), get: (id) => directory[id] },
      subagents: (request) => {
        requests.push(request)
        return tool(request.name)
      },
    }).list()
    expect(requests.map((r) => r.agent.definition.prompt)).toEqual([
      'Sin issue: entregá el PRD.\n\nsoy el refiner del proyecto',
      'soy helper',
    ])
  })

  it('refuses a source that does not exist, or an agent that is not in it, saying where', () => {
    const fails = (ref: string) => () => global({ agents: { prd: { ...CROSS, ref } } }).make()
    expect(fails('nope/refiner')).toThrow(
      'mem:agents/assistant: agents.prd: ref "nope/refiner": la fuente "nope" no existe — hay: acme-ai-flow',
    )
    expect(fails('acme-ai-flow/nobody')).toThrow(
      'mem:agents/assistant: agents.prd: no hay un agente "nobody" en la fuente "acme-ai-flow" — hay: refiner, lead',
    )
    expect(fails('acme-ai-flow/lead')).toThrow(
      /"acme-ai-flow\/lead" declara sus propios subagentes/,
    )
    expect(fails('/refiner')).toThrow(/es <agente> o <fuente>\/<agente>/)
  })

  it('without the sources of the app, a ref to another source does not load', () => {
    const source = () =>
      new DefinitionPipelineSource(
        new MemorySource({
          id: 'runner',
          agents: [agentDoc({ id: 'assistant', agents: { prd: CROSS } })],
          pipelines: [pipelineDoc({ id: 'p', on: ['x'], do: [{ agent: 'assistant' }] })],
        }),
        { providers, subagents: (request) => tool(request.name) },
      )
    expect(source).toThrow(/la fuente "acme-ai-flow" no existe — hay: ninguna otra/)
  })

  it('a change in the other source rebuilds the parent with the new prompt', () => {
    const other = project()
    const { make, requests } = global({ agents: { prd: CROSS } }, { 'acme-ai-flow': other })
    const source = make()
    source.list()
    other.set({
      agents: [agentDoc({ id: 'refiner', prompt: 'el prompt nuevo' })],
    })
    source.list()
    expect(requests.at(-1)?.agent.definition.prompt).toBe(
      'Sin issue: entregá el PRD.\n\nel prompt nuevo',
    )
  })
})
