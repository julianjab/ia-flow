import { describe, expect, it } from 'bun:test'
import { marksBoardStale } from './mountInbox.js'

describe('marksBoardStale', () => {
  it('un webhook que no es del CI marca el board viejo', () => {
    expect(marksBoardStale({ event: 'issues', payload: { action: 'labeled' } })).toBe(true)
    expect(marksBoardStale({ event: 'projects_v2_item', payload: { action: 'edited' } })).toBe(true)
    expect(marksBoardStale({ event: 'status', payload: {} })).toBe(true)
  })

  it('del CI, sólo el que termina', () => {
    for (const event of ['workflow_run', 'workflow_job', 'check_suite', 'check_run']) {
      expect(marksBoardStale({ event, payload: { action: 'completed' } })).toBe(true)
      expect(marksBoardStale({ event, payload: { action: 'requested' } })).toBe(false)
      expect(marksBoardStale({ event, payload: { action: 'in_progress' } })).toBe(false)
    }
  })
})
