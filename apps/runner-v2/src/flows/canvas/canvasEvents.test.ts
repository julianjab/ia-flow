import { describe, expect, it } from 'bun:test'
import type { CanvasPipeline } from '@ia-flow/shared'
import { namedReason } from './canvasEvents.js'
import { SEEDED_CONDITIONS } from './savedConditions.js'

const PIPELINE: CanvasPipeline = {
  id: 'p1',
  name: 'ping',
  on: 'github.issue_comment',
  uses: ['not-echo'],
  when: [{ field: 'comment.body', op: 'contains', value: '/ping' }],
  steps: [{ kind: 'action', action: 'comment', with: { body: 'pong' } }],
  enabled: true,
  created_at: '',
  updated_at: '',
}
const CONTEXT = { runner: { bot: 'ia-flow[bot]' } }

describe('namedReason', () => {
  it('la fila de una condición guardada se dice por su nombre; las propias quedan', () => {
    const reason =
      'no cumple: actor neq "ia-flow[bot]" (vino "ia-flow[bot]"); comment.body contains "/ping" (vino "pong")'
    expect(namedReason(reason, PIPELINE, SEEDED_CONDITIONS, CONTEXT)).toBe(
      'no cumple: No es eco (actor vino "ia-flow[bot]"); comment.body contains "/ping" (vino "pong")',
    )
  })

  it('sin la condición en uso, o sin login del runner, la razón queda como vino', () => {
    const reason = 'no cumple: actor neq "ia-flow[bot]" (vino "ia-flow[bot]")'
    expect(namedReason(reason, { ...PIPELINE, uses: [] }, SEEDED_CONDITIONS, CONTEXT)).toBe(reason)
    expect(namedReason(reason, PIPELINE, SEEDED_CONDITIONS, { runner: {} })).toBe(reason)
    expect(namedReason('deshabilitada', PIPELINE, SEEDED_CONDITIONS, CONTEXT)).toBe('deshabilitada')
  })
})
