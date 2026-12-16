import { describe, expect, it } from 'bun:test'
import { DefinitionPipelineSource, type DefinitionSource } from '@ia-flow/agent-engine-definitions'
import { inheritedTaskFields, taskEventCatalog } from './taskEventCatalog.js'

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
