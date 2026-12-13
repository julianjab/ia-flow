import { describe, expect, it } from 'bun:test'
import { Action } from '@ia-flow/agent-engine'
import type { CanvasPipeline } from '@ia-flow/shared'
import { z } from 'zod'
import { type CanvasProblemsInput, canvasProblems } from './canvasProblems.js'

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
  inputs: {},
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

/** Sin condiciones, con el contexto y los catálogos del fixture; `extra` pone lo demás. */
const problems = (p: CanvasPipeline, extra: Partial<CanvasProblemsInput> = {}) =>
  canvasProblems({ pipeline: p, conditions: [], context: CTX, catalogs, ...extra })

describe('canvasProblems', () => {
  it('returns nothing for a pipeline that loads', () => {
    expect(problems(pipeline('p', 'a'))).toEqual([])
  })

  it('scoping to repos needs a GitHub event; on one, it loads', () => {
    expect(problems({ ...pipeline('p', 'acme.lead'), repos: ['acme/api'] })).toEqual([
      'acotar a repos sólo vale para eventos de GitHub (github.*)',
    ])
    expect(problems({ ...pipeline('p', 'github.issues'), repos: ['acme/api'] })).toEqual([])
  })

  it('reports an action the catalog does not have', () => {
    const bad = {
      ...pipeline('p', 'a'),
      steps: [{ kind: 'action' as const, action: 'nope', with: {} }],
    }
    expect(problems(bad)[0]).toContain('nope')
  })

  it('reports a pipeline that emits the type it listens to', () => {
    expect(problems(pipeline('p', 'x', ['x']))).toEqual(['tipo repetido en la cadena: x → x'])
  })

  it('reports a cycle through another active pipeline', () => {
    const others = [pipeline('q', 'y', ['x'])]
    expect(problems(pipeline('p', 'x', ['y']), { others })).toEqual([
      'tipo repetido en la cadena: x → y → x',
    ])
  })

  it('ignores the stored copy of the pipeline being saved', () => {
    const stored = pipeline('p', 'x', ['y'])
    const edited = pipeline('p', 'x', ['z'])
    expect(problems(edited, { others: [stored, pipeline('q', 'y', ['x'])] })).toEqual([])
  })

  it('does not report a chain without a cycle', () => {
    const others = [pipeline('q', 'y', ['z'])]
    expect(problems(pipeline('p', 'x', ['y']), { others })).toEqual([])
  })

  it('a run cap needs a key; with one, it loads', () => {
    const capped = { ...pipeline('p', 'a'), max_runs: { max: 1, on_exhausted: [] } }
    expect(problems(capped)).toEqual(['el tope de corridas necesita una clave'])
    expect(problems({ ...capped, key: '{{issue.number}}' })).toEqual([])
  })

  it('reports an {{input.x}} the pipeline does not map; mapped, it loads', () => {
    const reading = {
      ...pipeline('p', 'a'),
      steps: [{ kind: 'action' as const, action: 'comment', with: { body: '{{input.pais}}' } }],
    }
    expect(problems(reading)).toEqual(['usa {{input.pais}} y la pipeline no lo mapea'])
    expect(problems({ ...reading, inputs: { pais: 'lead.pais' } })).toEqual([])
  })

  it('a composite: unknown id, a missing value, and a cycle through its emit', () => {
    const avisar = {
      id: 'avisar',
      name: 'Avisar',
      description: '',
      params: [{ name: 'tipo', label: 'Tipo', type: 'text' as const }],
      steps: [{ kind: 'emit' as const, type: 'x' }],
    }
    const using = (id: string, tipo = 'y') => ({
      ...pipeline('p', 'x'),
      steps: [{ kind: 'composite' as const, id, with: { tipo } }],
    })
    expect(problems(using('nada'), { composites: [avisar] })).toEqual([
      'usa "nada", que no es una acción compuesta',
    ])
    expect(problems(using('avisar', ''), { composites: [avisar] })).toEqual([
      '«Avisar» necesita un valor para «Tipo»',
    ])
    expect(problems(using('avisar'), { composites: [avisar] })).toEqual([
      'tipo repetido en la cadena: x → x',
    ])
  })
})
