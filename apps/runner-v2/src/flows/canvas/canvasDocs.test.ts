import { describe, expect, it } from 'bun:test'
import type { CanvasPipeline } from '@ia-flow/shared'
import { canvasEdges, canvasLimits, canvasPipelineDoc, limitsNode } from './canvasDocs.js'

const pipeline = (over: Partial<CanvasPipeline> = {}): CanvasPipeline => ({
  id: 'p1',
  name: 'ping',
  on: 'a',
  uses: [],
  when: [],
  steps: [{ kind: 'action', action: 'comment', with: { body: 'x' } }],
  on_error: [],
  enabled: true,
  created_at: '',
  updated_at: '',
  ...over,
})

describe('limitsNode', () => {
  it('maps the snake_case wire keys to the engine ones', () => {
    expect(limitsNode({ max_depth: 2, max_cost_per_origin: 1.5 })).toEqual({
      maxDepth: 2,
      maxCostPerOrigin: 1.5,
    })
  })

  it('keeps a zero depth, which means only the raw event', () => {
    expect(limitsNode({ max_depth: 0 })).toEqual({ maxDepth: 0 })
  })

  it('returns nothing when no key is set', () => {
    expect(limitsNode(undefined)).toBeUndefined()
    expect(limitsNode({})).toBeUndefined()
  })
})

describe('canvasEdges', () => {
  it('lists what each pipeline listens to and the fixed types it emits', () => {
    const edges = canvasEdges([
      pipeline({
        steps: [
          { kind: 'action', action: 'comment', with: {} },
          { kind: 'emit', type: 'b' },
        ],
      }),
    ])
    expect(edges).toEqual([{ pipelineId: 'p1', on: ['a'], emits: ['b'] }])
  })

  it('leaves out an emit whose type is a template', () => {
    const [edge] = canvasEdges([pipeline({ steps: [{ kind: 'emit', type: 'x.{{kind}}' }] })])
    expect(edge?.emits).toEqual([])
  })

  it('returns an empty list for no pipelines', () => {
    expect(canvasEdges([])).toEqual([])
  })
})

describe('canvasPipelineDoc', () => {
  it('carries the pipeline limits to the doc', () => {
    const doc = canvasPipelineDoc(pipeline({ limits: { max_depth: 3 } }), [], { runner: {} })
    expect(doc.limits).toEqual({ maxDepth: 3 })
  })

  it('has no limits key when the pipeline sets none', () => {
    expect('limits' in canvasPipelineDoc(pipeline(), [], { runner: {} })).toBe(false)
  })
})

describe('canvasLimits', () => {
  it('reads the org settings on every call, so edits apply without reloading', () => {
    let limits: { max_depth?: number } = {}
    const read = canvasLimits({ settings: () => ({ limits }) })
    expect(read()).toBeUndefined()
    limits = { max_depth: 4 }
    expect(read()).toEqual({ maxDepth: 4 })
  })
})

describe('canvasPipelineDoc: las salidas', () => {
  it('log, ignore y la salida «error» como los lee el engine', () => {
    expect(
      canvasPipelineDoc(
        pipeline({
          steps: [{ kind: 'log', text: 'hola {{actor}}' }, { kind: 'ignore' }],
          on_error: [{ kind: 'ignore' }, { kind: 'action', action: 'comment', with: {} }],
        }),
        [],
        { runner: {} },
      ),
    ).toMatchObject({
      do: [{ log: 'hola {{actor}}' }, { ignore: 'ok' }],
      onError: { to: [{ ignore: 'error' }, { action: 'comment' }] },
    })
    expect(canvasPipelineDoc(pipeline(), [], { runner: {} })).not.toHaveProperty('onError')
  })

  it('el grafo de tipos también ve los emit de la salida «error»', () => {
    expect(
      canvasEdges([pipeline({ on_error: [{ kind: 'emit', type: 'x.failed' }] })])[0]?.emits,
    ).toEqual(['x.failed'])
  })
})

describe('canvasPipelineDoc: clave y tope de corridas', () => {
  it('la clave pasa con ifQueued keep: cada evento de la misma clave cuenta', () => {
    expect(
      canvasPipelineDoc(pipeline({ key: '{{issue.number}}' }), [], { runner: {} }),
    ).toMatchObject({ key: '{{issue.number}}', ifQueued: 'keep' })
    const plain = canvasPipelineDoc(pipeline(), [], { runner: {} })
    expect(plain).not.toHaveProperty('key')
    expect(plain).not.toHaveProperty('ifQueued')
  })

  it('max_runs sin on_exhausted deja una nota con la clave; con pasos, esos pasos', () => {
    expect(
      canvasPipelineDoc(
        pipeline({ key: '{{issue.number}}', max_runs: { max: 1, on_exhausted: [] } }),
        [],
        { runner: {} },
      ).maxRuns,
    ).toEqual({ max: 1, onExhausted: [{ log: 'tope: ya corrió 1 vez para {{issue.number}}' }] })
    expect(
      canvasPipelineDoc(
        pipeline({ max_runs: { max: 2, on_exhausted: [{ kind: 'ignore' }] } }),
        [],
        { runner: {} },
      ).maxRuns,
    ).toEqual({ max: 2, onExhausted: [{ ignore: 'ok' }] })
  })

  it('el grafo de tipos ve los emit de on_exhausted', () => {
    expect(
      canvasEdges([
        pipeline({ max_runs: { max: 1, on_exhausted: [{ kind: 'emit', type: 'x.tope' }] } }),
      ])[0]?.emits,
    ).toEqual(['x.tope'])
  })
})
