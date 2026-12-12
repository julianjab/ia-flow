import { describe, expect, it } from 'bun:test'
import type { CanvasPipeline, EventLogEntry } from '@ia-flow/shared'
import { canvasEvents, namedReason } from './canvasEvents.js'
import { SEEDED_CONDITIONS } from './savedConditions.js'

const PIPELINE: CanvasPipeline = {
  id: 'p1',
  name: 'ping',
  on: 'github.issue_comment',
  inputs: {},
  uses: ['not-echo'],
  when: [{ field: 'comment.body', op: 'contains', value: '/ping' }],
  steps: [{ kind: 'action', action: 'comment', with: { body: 'pong' } }],
  on_error: [],
  emits: [],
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

  it('el grupo de «No es eco» se dice por su nombre, con lo que vino en cada campo', () => {
    const reason =
      'no cumple: any(actor neq "ia-flow[bot]" (vino "ia-flow[bot]"); edad_escritura_runner gt 30 (vino 2)); comment.body contains "/ping" (vino "a; (b)")'
    expect(namedReason(reason, PIPELINE, SEEDED_CONDITIONS, CONTEXT)).toBe(
      'no cumple: No es eco (actor vino "ia-flow[bot]", edad_escritura_runner vino 2); comment.body contains "/ping" (vino "a; (b)")',
    )
  })

  it('un grupo que no salió de una condición guardada queda como vino', () => {
    const reason = 'no cumple: any(label eq "x" (vino nada); label eq "y" (vino nada))'
    expect(namedReason(reason, PIPELINE, SEEDED_CONDITIONS, CONTEXT)).toBe(reason)
  })

  it('sin la condición en uso, o sin login del runner, la razón queda como vino', () => {
    const reason = 'no cumple: actor neq "ia-flow[bot]" (vino "ia-flow[bot]")'
    expect(namedReason(reason, { ...PIPELINE, uses: [] }, SEEDED_CONDITIONS, CONTEXT)).toBe(reason)
    expect(namedReason(reason, PIPELINE, SEEDED_CONDITIONS, { runner: {} })).toBe(reason)
    expect(namedReason('deshabilitada', PIPELINE, SEEDED_CONDITIONS, CONTEXT)).toBe('deshabilitada')
  })
})

describe('canvasEvents', () => {
  const entry = (patch: Partial<EventLogEntry>): EventLogEntry => ({
    id: 'e1',
    type: 'github.issue_comment',
    occurred_at: '2026-12-11T00:00:00Z',
    depth: 0,
    summary: {},
    outcome: 'dispatched',
    decisions: [{ pipeline_id: 'canvas-p1', source_id: 'canvas', verdict: 'ran' }],
    ...patch,
  })

  it('carries the lineage of the event: origin, parent and depth', () => {
    const [event] = canvasEvents(
      [entry({ id: 'c', origin_id: 'root', parent_id: 'b', depth: 2 })],
      PIPELINE,
      SEEDED_CONDITIONS,
      CONTEXT,
      10,
    )
    expect(event).toMatchObject({ id: 'c', origin_id: 'root', parent_id: 'b', depth: 2 })
  })

  it('carries what its run left said: the log entries and «ignorado por …»', () => {
    const notes = [
      { kind: 'log' as const, text: 'pong para ana' },
      { kind: 'ignored' as const, text: 'ignorado por ok' },
    ]
    const [event] = canvasEvents(
      [
        entry({
          decisions: [{ pipeline_id: 'canvas-p1', source_id: 'canvas', verdict: 'ran', notes }],
        }),
      ],
      PIPELINE,
      SEEDED_CONDITIONS,
      CONTEXT,
      10,
    )
    expect(event?.notes).toEqual(notes)
    const [plain] = canvasEvents([entry({})], PIPELINE, SEEDED_CONDITIONS, CONTEXT, 10)
    expect(plain).not.toHaveProperty('notes')
  })

  it('leaves origin and parent out of a raw event written before the lineage, depth 0', () => {
    const [event] = canvasEvents([entry({})], PIPELINE, SEEDED_CONDITIONS, CONTEXT, 10)
    expect(event).toBeDefined()
    expect('origin_id' in (event ?? {})).toBe(false)
    expect('parent_id' in (event ?? {})).toBe(false)
    expect(event?.depth).toBe(0)
  })

  it('skips events with no decision for the pipeline and honors the limit', () => {
    const entries = [entry({ id: 'other', decisions: [] }), entry({ id: 'a' }), entry({ id: 'b' })]
    expect(canvasEvents(entries, PIPELINE, SEEDED_CONDITIONS, CONTEXT, 1).map((e) => e.id)).toEqual(
      ['a'],
    )
  })
})
