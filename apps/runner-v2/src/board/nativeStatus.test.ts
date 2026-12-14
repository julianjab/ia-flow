import { describe, expect, it } from 'bun:test'
import { columnOfIssue, columnsOf, sharesStatus, statusName } from './nativeStatus.js'

const scheme = {
  prefix: 'status:',
  statuses: ['Todo', 'Refine', 'Build', 'Review'],
  statusMap: { Todo: 'Todo', Refine: 'In progress', Build: 'In progress', Review: 'In review' },
}

describe('nativeStatus', () => {
  it('a Status of one column is that column, whatever the labels', () => {
    expect(columnOfIssue('In review', ['status:build'], scheme)).toEqual({ column: 'Review' })
    expect(columnOfIssue('in review', [], scheme)).toEqual({ column: 'Review' })
  })

  it('a Status out of the map, or none, is no column', () => {
    expect(columnOfIssue('Done', [], scheme)).toEqual({})
    expect(columnOfIssue(undefined, ['status:build'], scheme)).toEqual({})
  })

  it('a shared Status is told apart by the column label; the most advanced if two', () => {
    expect(columnsOf('In progress', scheme)).toEqual(['Refine', 'Build'])
    expect(sharesStatus('Build', scheme)).toBe(true)
    expect(sharesStatus('Todo', scheme)).toBe(false)
    expect(columnOfIssue('In progress', ['status:refine'], scheme)).toEqual({ column: 'Refine' })
    expect(columnOfIssue('In progress', ['status:refine', 'status:build'], scheme)).toEqual({
      column: 'Build',
    })
    expect(columnOfIssue('In progress', ['status:review'], scheme)).toEqual({ ambiguous: true })
  })

  it('reads the Status name as REST and webhooks send it, or as a string', () => {
    expect(statusName({ category: 'planned', id: 3, name: 'Todo' })).toBe('Todo')
    expect(statusName('Todo')).toBe('Todo')
    expect(statusName(null)).toBeUndefined()
  })
})
