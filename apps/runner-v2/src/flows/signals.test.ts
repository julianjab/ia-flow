import { describe, expect, it } from 'bun:test'
import { intakeSignals } from './signals.js'

const intake = (options: Record<string, unknown>) => ({
  id: 'intake',
  on: ['github.issues'],
  do: [{ action: 'resolve_task', with: options }],
})

describe('intakeSignals', () => {
  it('turns on what the intake of the config asks for, in catalog order', () => {
    const pipelines = [
      intake({ notifyParent: true, childPrdOn: ['Refined'] }),
      intake({ unblockDependents: true, notifySiblingConflicts: 'board' }),
    ]
    expect(intakeSignals(pipelines, false)).toEqual([
      'unblockDependents',
      'notifyParent',
      'childPrdOn',
      'notifySiblingConflicts',
    ])
  })

  it('leaves off an option set to false, an unknown one and another action', () => {
    const pipelines = [
      intake({ notifyParent: false, when: [{ field: 'x', op: 'exists' }] }),
      { id: 'other', on: ['x'], do: [{ action: 'update_issue', with: { notifyParent: true } }] },
    ]
    expect(intakeSignals(pipelines, false)).toEqual([])
  })

  it('finds the intake inside a nested step and adds stacking from a project', () => {
    const nested = {
      id: 'n',
      on: ['x'],
      do: [{ parallel: [intake({ notifyParentOfLabels: ['blocked'] }).do[0]] }],
    }
    expect(intakeSignals([nested], true)).toEqual(['notifyParentOfLabels', 'stacking'])
  })
})
