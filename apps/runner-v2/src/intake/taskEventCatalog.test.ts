import { describe, expect, it } from 'bun:test'
import { taskEventCatalog } from './taskEventCatalog.js'

const catalog = taskEventCatalog()
const paths = (on: string[], fields: string[]) =>
  catalog.unknownFields(on, fields).map((problem) => problem.path)

describe('taskEventCatalog', () => {
  it('conoce cada evento de una task, con los campos de toda task y los suyos', () => {
    expect(catalog.has('issue.status_changed')).toBe(true)
    expect(catalog.has('issue.child_closed')).toBe(true)
    expect(
      paths(
        ['issue.status_changed'],
        ['to', 'from', 'sender', 'item.labels', 'item.blocked', 'task.pr.number', 'eventType'],
      ),
    ).toEqual([])
    expect(paths(['issue.child_closed'], ['stateReason', 'builtDependents.0', 'child'])).toEqual([])
  })

  it('lo que el intake suma al publicar también cuenta', () => {
    expect(paths(['issue_comment'], ['message', 'replayed', 'body', 'author'])).toEqual([])
    expect(paths(['check_suite'], ['event.payload.conclusion', 'message'])).toEqual([])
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
})
