import { describe, expect, it } from 'bun:test'
import { Action } from '@ia-flow/agent-engine'
import type { CanvasPipeline } from '@ia-flow/shared'
import { z } from 'zod'
import { canvasProblems } from './canvasProblems.js'

class FakeComment extends Action<z.ZodObject<{ body: z.ZodString }>> {
  readonly description = 'comenta'
  readonly input = z.strictObject({ body: z.string() })
  constructor() {
    super({ id: 'comment' })
  }
  async execute(): Promise<string> {
    return 'ok'
  }
}

const CTX = { runner: { bot: 'bot' } }
const catalogs = { actions: { comment: new FakeComment() } }

const pipeline = (id: string, on: string, emits: string[] = []): CanvasPipeline => ({
  id,
  name: id,
  on,
  uses: [],
  when: [],
  steps: [
    { kind: 'action', action: 'comment', with: { body: 'x' } },
    ...emits.map((type) => ({ kind: 'emit' as const, type })),
  ],
  on_error: [],
  emits: [],
  enabled: true,
  created_at: '',
  updated_at: '',
})

describe('canvasProblems', () => {
  it('returns nothing for a pipeline that loads', () => {
    expect(canvasProblems(pipeline('p', 'a'), [], CTX, catalogs)).toEqual([])
  })

  it('reports an action the catalog does not have', () => {
    const bad = {
      ...pipeline('p', 'a'),
      steps: [{ kind: 'action' as const, action: 'nope', with: {} }],
    }
    expect(canvasProblems(bad, [], CTX, catalogs)[0]).toContain('nope')
  })

  it('reports a pipeline that emits the type it listens to', () => {
    expect(canvasProblems(pipeline('p', 'x', ['x']), [], CTX, catalogs)).toEqual([
      'tipo repetido en la cadena: x → x',
    ])
  })

  it('reports a cycle through another active pipeline', () => {
    const others = [pipeline('q', 'y', ['x'])]
    expect(canvasProblems(pipeline('p', 'x', ['y']), [], CTX, catalogs, others)).toEqual([
      'tipo repetido en la cadena: x → y → x',
    ])
  })

  it('ignores the stored copy of the pipeline being saved', () => {
    const stored = pipeline('p', 'x', ['y'])
    const edited = pipeline('p', 'x', ['z'])
    expect(canvasProblems(edited, [], CTX, catalogs, [stored, pipeline('q', 'y', ['x'])])).toEqual(
      [],
    )
  })

  it('does not report a chain without a cycle', () => {
    const others = [pipeline('q', 'y', ['z'])]
    expect(canvasProblems(pipeline('p', 'x', ['y']), [], CTX, catalogs, others)).toEqual([])
  })

  it('a run cap needs a key; with one, it loads', () => {
    const capped = { ...pipeline('p', 'a'), max_runs: { max: 1, on_exhausted: [] } }
    expect(canvasProblems(capped, [], CTX, catalogs)).toEqual([
      'el tope de corridas necesita una clave',
    ])
    expect(canvasProblems({ ...capped, key: '{{issue.number}}' }, [], CTX, catalogs)).toEqual([])
  })
})
