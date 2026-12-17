import { Database } from 'bun:sqlite'
import { describe, expect, it } from 'bun:test'
import type { Action, PipelineExecutionContext } from '@ia-flow/agent-engine'
import { z } from 'zod'
import { AssistantDesk } from '../../assistant/AssistantDesk.js'
import type { ActivityPort } from '../../inbox/ActivityPort.js'
import type { InboxService } from '../../inbox/InboxService.js'
import { SqliteImprovementStore } from '../../storage/SqliteImprovementStore.js'
import type { ActionContext } from '../defineAction.js'
import assistantActions from './assistant.js'

/** Una tarea cuyo issue ya se cerró con el merge: no está en el board, pero corrió. */
const activity = {
  executions: () => [{ id: 'exec-1', status: 'done' }],
  eventsForTask: () => [{ type: 'pull_request' }],
  trace: () => [{ name: 'agent implementer', attributes: {} }],
  recentEvents: () => [],
} as unknown as ActivityPort

/** Con qué se pidió la bandeja (`projectId`, `for`). */
const inboxCalls: unknown[][] = []
const inbox = {
  item: async () => undefined,
  detail: async () => undefined,
  explain: async () => undefined,
  inbox: async (...args: unknown[]) => {
    inboxCalls.push(args)
    return { items: [], projects: [] }
  },
  rest: async () => ({ columns: [] }),
} as unknown as Pick<InboxService, 'inbox' | 'item' | 'detail' | 'explain' | 'rest'>

function mount(options: Record<string, unknown> = { engine: 'julianjab/ia-flow' }) {
  const improvements = new SqliteImprovementStore(new Database(':memory:'))
  const desk = new AssistantDesk()
  desk.connect({
    inbox,
    activity,
    config: () => ({ projects: [], pipelines: [], agents: [], providers: [], mcp: [] }),
    status: () => ({}),
    improvements,
  })
  const ctx = { services: { assistant: desk }, agentId: 'retrospective', options } as ActionContext
  const tools = assistantActions.flatMap((definition) =>
    [definition.create(ctx)].flat(),
  ) as Action[]
  const tool = (name: string) => {
    const found = tools.find((candidate) => candidate.id === name)
    if (!found) throw new Error(`falta ${name}`)
    return found
  }
  return { improvements, tools, tool }
}

/** El evento de la pipeline: el `pull_request` mergeado de la tarea. */
const run = {
  event: {
    type: 'pull_request',
    payload: { task: { id: 'o/r#1' }, pr: { url: 'https://github.com/o/r/pull/9' } },
  },
  execution: { id: 'exec-9' },
} as unknown as PipelineExecutionContext

const proposal = {
  title: 'Documentar el lint',
  body: '## Problema\nx',
  reason: 'costó tres vueltas',
}

describe('the assistant tools in the pipeline of a task', () => {
  it('every input converts to the JSON Schema the model sees', () => {
    for (const action of mount().tools) {
      expect(() => z.toJSONSchema(action.input), action.id).not.toThrow()
    }
  })

  it('a docs improvement goes to the repo of the task, pending in the inbox', async () => {
    const { improvements, tool } = mount()
    const said = await tool('propose_improvement').execute({ target: 'docs', ...proposal }, run)
    expect(said).toContain('guardada en la bandeja')
    expect(improvements.list('open')).toEqual([
      expect.objectContaining({
        task_ref: 'o/r#1',
        pr_url: 'https://github.com/o/r/pull/9',
        agent: 'retrospective',
        execution_id: 'exec-9',
        target: 'docs',
        repo: 'o/r',
        title: 'Documentar el lint',
      }),
    ])
  })

  it('engine and config go to the repos the agent was given; one not given is refused', async () => {
    const { improvements, tool } = mount({ engine: 'o/engine', config: 'o/deploy' })
    await tool('propose_improvement').execute({ target: 'engine', ...proposal }, run)
    await tool('propose_improvement').execute(
      { target: 'config', ...proposal, title: 'Subir maxToolRounds' },
      run,
    )
    expect(
      improvements
        .list()
        .map((p) => p.repo)
        .sort(),
    ).toEqual(['o/deploy', 'o/engine'])

    const bare = mount({})
    await expect(
      bare.tool('propose_improvement').execute({ target: 'config', ...proposal }, run),
    ).rejects.toThrow(/no declaró el repo de `config`/)
  })

  it('an added improvement without repo goes to the repo of its target', async () => {
    const { improvements, tool } = mount()
    await tool('assistant_add_improvement').execute({ target: 'engine', ...proposal }, run)
    expect(improvements.list('open')).toEqual([
      expect.objectContaining({ target: 'engine', repo: 'julianjab/ia-flow' }),
    ])
    await expect(
      tool('assistant_add_improvement').execute({ target: 'config', ...proposal }, run),
    ).rejects.toThrow('necesita repo')
  })

  it('does not repeat one already pending, and lists what is pending', async () => {
    const { improvements, tool } = mount()
    await tool('propose_improvement').execute({ target: 'docs', ...proposal }, run)
    const again = await tool('propose_improvement').execute(
      { target: 'docs', ...proposal, title: 'documentar el LINT' },
      run,
    )
    expect(again).toContain('Ya hay una propuesta igual')
    expect(improvements.list()).toHaveLength(1)
    expect(JSON.parse(String(await tool('list_improvements').execute({}, run)))).toEqual({
      pending: [expect.objectContaining({ task_ref: 'o/r#1', target: 'docs', repo: 'o/r' })],
      decided: [],
    })
  })

  it('shows what people already opened or dismissed, newest first, with who decided', async () => {
    const { improvements, tool } = mount()
    const base = {
      task_ref: 'o/r#7',
      agent: 'retrospective',
      target: 'docs' as const,
      repo: 'o/r',
      body: 'b',
      reason: 'r',
    }
    const dismissed = improvements.add({ ...base, title: 'Documentar el formato' })
    improvements.decide(dismissed.id, { status: 'dismissed', by: 'julian' })
    const opened = improvements.add({ ...base, target: 'engine', repo: 'o/engine', title: 'X' })
    improvements.decide(opened.id, {
      status: 'opened',
      by: 'ana',
      issue_url: 'https://github.com/o/engine/issues/3',
    })
    improvements.add({ ...base, title: 'Pendiente' })

    const history = JSON.parse(String(await tool('list_improvements').execute({}, run)))
    expect(history.pending.map((p: { title: string }) => p.title)).toEqual(['Pendiente'])
    expect(history.decided).toEqual([
      expect.objectContaining({
        id: opened.id,
        status: 'opened',
        decided_by: 'ana',
        issue_url: 'https://github.com/o/engine/issues/3',
      }),
      expect.objectContaining({ id: dismissed.id, status: 'dismissed', decided_by: 'julian' }),
    ])
  })

  it('reads the task although it left the board, and only that task', async () => {
    const { tool } = mount()
    const detail = JSON.parse(
      String(await tool('assistant_get_task').execute({ ref: 'o/r#1' }, run)),
    )
    expect(detail.executions).toEqual([{ id: 'exec-1', status: 'done' }])
    expect(detail.item).toMatchObject({ ref: 'o/r#1' })
    await expect(tool('assistant_get_task').execute({ ref: 'o/r#2' }, run)).rejects.toThrow(
      /Fuera de contexto/,
    )
  })

  it('reads the runner status from the context of a task, with the time', async () => {
    const { tool } = mount()
    const status = JSON.parse(String(await tool('assistant_runner_status').execute({}, run)))
    expect(Date.parse(status.now)).not.toBeNaN()
    expect(status.live_executions).toEqual([])
  })

  it('lists the board by column, with an input the model can see, but not in the context of a task', async () => {
    const { tool } = mount()
    const board = tool('assistant_list_board')
    expect(() => z.toJSONSchema(board.input)).not.toThrow()
    expect(Object.keys(z.toJSONSchema(board.input).properties ?? {})).toEqual([
      'status',
      'project_id',
      'offset',
      'limit',
    ])
    await expect(board.execute({}, run)).rejects.toThrow(/usá assistant_get_task/)
  })

  it('searching the traces needs a runner that keeps them in a database', async () => {
    const { tool } = mount()
    await expect(
      tool('assistant_search_traces').execute({ text: 'pause_turn' }, run),
    ).rejects.toThrow(/no guarda las trazas/)
  })

  it('does not propose actions on a task: nobody is there to confirm them', async () => {
    const { tool } = mount()
    await expect(
      tool('assistant_propose_action').execute({ ref: 'o/r#1', action: 'merge', reason: 'x' }, run),
    ).rejects.toThrow(/no se proponen acciones/)
  })

  it('a Slack message that is not of a task gets the whole runner; list_tasks with for asks for that person', async () => {
    const { tool } = mount()
    const dm = {
      event: { type: 'slack.message', payload: { text: '¿qué tengo pendiente?', isDm: true } },
    } as unknown as PipelineExecutionContext
    inboxCalls.length = 0
    expect(await tool('assistant_list_tasks').execute({ for: 'ana' }, dm)).toContain('tasks')
    expect(inboxCalls).toEqual([[undefined, 'ana']])
  })

  describe('the `for` option pins whose inbox list_tasks reads', () => {
    const asker = (login?: string) =>
      ({
        event: { type: 'slack.message', payload: { text: 'dame la bandeja de otra', isDm: true } },
        steps: { asker: login === undefined ? {} : { login } },
      }) as unknown as PipelineExecutionContext
    const pinned = () =>
      mount({ engine: 'julianjab/ia-flow', for: '{{steps.asker.login}}' }).tool(
        'assistant_list_tasks',
      )

    it('reads the inbox of the login the config resolves, per run', async () => {
      const tool = pinned()
      inboxCalls.length = 0
      await tool.execute({}, asker('ana'))
      await tool.execute({}, asker('beto'))
      expect(inboxCalls).toEqual([
        [undefined, 'ana'],
        [undefined, 'beto'],
      ])
    })

    it('the model cannot choose another login: the tool has no `for`', async () => {
      const tool = pinned()
      expect(tool.input.safeParse({ for: 'otra' }).success).toBe(false)
      expect(tool.input.safeParse({}).success).toBe(true)
      expect(tool.description).not.toContain('Con `for`')
      // Ni aunque llegue por una vía que no valida el schema: gana el de la config.
      inboxCalls.length = 0
      await tool.execute({ for: 'otra' } as never, asker('ana'))
      expect(inboxCalls).toEqual([[undefined, 'ana']])
    })

    it('fails closed when the login does not resolve: it never falls back to the whole runner', async () => {
      const tool = pinned()
      inboxCalls.length = 0
      await expect(tool.execute({}, asker())).rejects.toThrow(/no resolvió a ningún login/)
      await expect(tool.execute({}, asker('  '))).rejects.toThrow(/no resolvió a ningún login/)
      expect(inboxCalls).toEqual([])
    })

    it('without the option nothing changes: the model still passes `for`', () => {
      const { tool } = mount()
      const list = tool('assistant_list_tasks')
      expect(list.input.safeParse({ for: 'ana' }).success).toBe(true)
      expect(list.description).toContain('Con `for`')
    })
  })

  it('outside a request and outside the pipeline of a task, it says why', async () => {
    const { tool } = mount()
    const loose = { event: { type: 'x', payload: {} } } as unknown as PipelineExecutionContext
    await expect(tool('list_improvements').execute({}, loose)).rejects.toThrow(
      /pipeline de una tarea/,
    )
  })
})
