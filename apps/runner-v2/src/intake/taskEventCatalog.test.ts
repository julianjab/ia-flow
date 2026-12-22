import { describe, expect, it } from 'bun:test'
import {
  DefinitionPipelineSource,
  type DefinitionSource,
  SourceBuilder,
} from '@ia-flow/agent-engine-definitions'
import { TASK_EVENTS } from '@ia-flow/shared'
import { inheritedTaskFields, isRawType, taskEventCatalog } from './taskEventCatalog.js'

const catalog = taskEventCatalog()
const paths = (on: string[], fields: string[]) =>
  catalog.unknownFields(on, fields).map((problem) => problem.path)

describe('taskEventCatalog', () => {
  it('conoce cada evento de una task, con los campos de toda task y los suyos', () => {
    expect(catalog.has('issue.status_changed')).toBe(true)
    expect(catalog.has('issue.child_labeled')).toBe(true)
    expect(
      paths(
        ['issue.status_changed'],
        ['to', 'from', 'sender', 'item.labels', 'item.blocked', 'task.pr.number', 'eventType'],
      ),
    ).toEqual([])
    expect(paths(['issue.child_labeled'], ['label', 'child', 'childUrl'])).toEqual([])
  })

  it('un review trae sus hechos y los de los hilos del PR', () => {
    expect(
      paths(
        ['pull_request_review'],
        [
          'review.body',
          'review.state',
          'review.authorIsBot',
          'review.threads.unresolvedHuman',
          'threads.unresolved',
          'threads.truncated',
          'threads.list',
        ],
      ),
    ).toEqual([])
    expect(paths(['pull_request_review'], ['review.treads.total'])).toEqual(['review.treads.total'])
  })

  it('lo que el intake suma al publicar también cuenta', () => {
    expect(paths(['issue_comment'], ['message', 'replayed', 'body', 'author'])).toEqual([])
    expect(paths(['check_suite'], ['event.payload.conclusion', 'message'])).toEqual([])
  })

  it('un comentario que llegó por Slack: su origen, el hilo y cómo contestar', () => {
    expect(
      paths(
        ['issue_comment'],
        ['source', 'slack.channel', 'slack.threadTs', 'slack.thread', 'replyInstructions'],
      ),
    ).toEqual([])
  })

  it('un comentario que una pipeline triada y vuelve a publicar lleva `triaged`', () => {
    expect(paths(['issue_comment'], ['triaged'])).toEqual([])
  })

  it('una pipeline que filtra los comentarios de Slack carga; un typo en el mismo campo no', () => {
    const load = (field: string) => {
      const source: DefinitionSource = {
        version: () => '1',
        read: () => ({
          id: 's',
          source: { path: 'mem:source', doc: {} },
          agents: [],
          pipelines: [
            {
              path: 'mem:pipelines/slack-mirror',
              doc: {
                id: 'slack-mirror',
                on: ['issue_comment'],
                when: [{ field, op: 'eq', value: 'slack' }],
                do: [{ emit: 'x' }],
              } as never,
            },
          ],
        }),
      }
      return new DefinitionPipelineSource(source, { events: catalog })
    }
    expect(() => load('source')).not.toThrow()
    expect(() => load('sourc')).toThrow(/"sourc" no es un campo de issue_comment/)
  })

  it('un typo no pasa y sugiere el campo', () => {
    const [problem] = catalog.unknownFields(['issue.status_changed'], ['item.lables'])
    expect(problem?.reason).toContain('item.labels')
    expect(paths(['pull_request_review'], ['reviwer'])).toEqual(['reviwer'])
  })

  it('los crudos no se declaran: una pipeline sobre github.* no se juzga', () => {
    expect(catalog.has('github.issues')).toBe(false)
    expect(paths(['github.issues'], ['issue.labels.0.name'])).toEqual([])
  })

  it('lo que hereda un evento del engine: la task (owner, repo, number, item, task) y el PR', () => {
    const inherited = inheritedTaskFields().map((field) => field.path)
    expect(inherited).toEqual(expect.arrayContaining(['owner', 'number', 'item.labels', 'task.ci']))
    expect(inherited.some((path) => path.startsWith('pr.'))).toBe(true)
    expect(inherited).not.toContain('eventType')
    expect(inherited).not.toContain('message')
    expect(new Set(inherited).size).toBe(inherited.length)
  })
})

describe('los on que publica el runner no avisan como "nadie lo publica"', () => {
  /** Lo que escucha una config: los crudos que acepta el servidor, cada evento que publica el
   *  intake y los del engine. */
  const ON = [
    'github.projects_v2_item',
    'github.issues',
    'github.issue_comment',
    'github.pull_request',
    'github.pull_request_review',
    'github.check_suite',
    'github.workflow_run',
    'slack.message',
    'slack.home_opened',
    'slack.action',
    'issue.child_closed',
    'issue.unblocked',
    'issue.related_merged',
    'issue.blockers_refined',
    'issue.child_status_changed',
    'issue.child_labeled',
    'issue.pr_conflict',
    'issue.base_merged',
    'issue.answered',
    ...TASK_EVENTS.map(({ type }) => type),
  ]

  function build(on: string[]) {
    const builder = new SourceBuilder({
      events: taskEventCatalog(),
      inheritedFields: inheritedTaskFields(),
      publishedOutside: isRawType,
      functions: { noop: () => undefined },
    })
    builder.build({
      id: 's',
      source: { path: 'source.yaml', doc: {} },
      agents: [],
      pipelines: [
        { path: 'pipelines/all.yaml', doc: { id: 'all', on, do: [{ function: 'noop' }] } },
      ],
    })
    return builder.unknownTriggers
  }

  it('una config que escucha todo lo que publica el runner carga sin avisos', () => {
    expect(build(ON)).toEqual([])
  })

  it('issue.child_closed trae el hijo, cómo cerró y lo construido sobre él', () => {
    expect(
      paths(
        ['issue.child_closed'],
        ['child', 'childUrl', 'stateReason', 'builtDependents', 'item.labels'],
      ),
    ).toEqual([])
  })

  it('un typo sí avisa', () => {
    expect(build(['issue.status_chaged']).map(({ on }) => on)).toEqual(['issue.status_chaged'])
  })
})

describe('slack.message en el catálogo del runner', () => {
  const intake = (field: string) => () =>
    new SourceBuilder({
      events: taskEventCatalog(),
      functions: { noop: () => undefined },
    }).build({
      id: 'global',
      source: { path: 'runner.yaml', doc: {} },
      agents: [],
      pipelines: [
        {
          path: 'runner.yaml: sources.pipelines[0]',
          doc: {
            id: 'intake-slack',
            on: ['slack.message'],
            when: [{ field, op: 'eq', value: true }],
            do: [{ function: 'noop' }],
          } as never,
        },
      ],
    })

  it('el when del intake de Slack se valida: un campo que no existe no carga', () => {
    expect(intake('root.fromSelf')).not.toThrow()
    expect(intake('root.fromSelff')).toThrow(/root\.fromSelff/)
  })

  it('el when sobre slack.action se valida: actionId matches sí, un campo mal escrito no carga', () => {
    const click = (field: string) => () =>
      new SourceBuilder({
        events: taskEventCatalog(),
        functions: { noop: () => undefined },
      }).build({
        id: 'global',
        source: { path: 'runner.yaml', doc: {} },
        agents: [],
        pipelines: [
          {
            path: 'runner.yaml: sources.pipelines[0]',
            doc: {
              id: 'slack-proposals',
              on: ['slack.action'],
              when: [{ field, op: 'matches', value: '^ia-flow\\.proposal\\.' }],
              do: [{ function: 'noop' }],
            } as never,
          },
        ],
      })
    expect(click('actionId')).not.toThrow()
    expect(click('actionid')).toThrow(/actionid/)
  })

  it('el when sobre slack.home_opened también: tab sí, un campo mal escrito no carga', () => {
    const home = (field: string) => () =>
      new SourceBuilder({
        events: taskEventCatalog(),
        functions: { noop: () => undefined },
      }).build({
        id: 'global',
        source: { path: 'runner.yaml', doc: {} },
        agents: [],
        pipelines: [
          {
            path: 'runner.yaml: sources.pipelines[0]',
            doc: {
              id: 'home',
              on: ['slack.home_opened'],
              when: [{ field, op: 'eq', value: 'home' }],
              do: [{ function: 'noop' }],
            } as never,
          },
        ],
      })
    expect(home('tab')).not.toThrow()
    expect(home('tabs')).toThrow(/tabs/)
  })

  it('los github.* crudos siguen sin juzgarse', () => {
    expect(catalog.has('github.issues')).toBe(false)
  })
})
