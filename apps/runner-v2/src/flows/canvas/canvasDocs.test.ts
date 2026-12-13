import { describe, expect, it } from 'bun:test'
import type { CanvasPipeline, CompositeAction } from '@ia-flow/shared'
import {
  canvasAgentDocs,
  canvasEdges,
  canvasLimits,
  canvasPipelineDoc,
  limitsNode,
  resolvedPipeline,
} from './canvasDocs.js'

const pipeline = (over: Partial<CanvasPipeline> = {}): CanvasPipeline => ({
  id: 'p1',
  name: 'ping',
  on: 'a',
  inputs: {},
  uses: [],
  when: [],
  steps: [{ kind: 'action', action: 'comment', with: { body: 'x' } }],
  on_error: [],
  emits: [],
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

  it('a pipeline scoped to repos checks the repo of the event first', () => {
    const doc = canvasPipelineDoc(
      pipeline({
        repos: ['acme/api', 'acme/web'],
        when: [{ field: 'action', op: 'eq', value: 'created' }],
      }),
      [],
      { runner: {} },
    )
    expect(doc.when).toEqual([
      { field: 'repository.full_name', op: 'in', value: ['acme/api', 'acme/web'] },
      { field: 'action', op: 'eq', value: 'created' },
    ])
  })

  it('no repos (or an empty list) adds no condition', () => {
    expect('when' in canvasPipelineDoc(pipeline({ repos: [] }), [], { runner: {} })).toBe(false)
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
    ).toEqual({ max: 1, onExhausted: [{ log: 'para la clave {{issue.number}}' }] })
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

const CLASSIFY = pipeline({
  steps: [
    {
      kind: 'agent',
      prompt: 'Clasificá el lead {{lead_id}}',
      exits: [
        {
          name: 'calificado',
          when: 'tiene presupuesto',
          steps: [{ kind: 'emit', type: 'acme.lead.qualified', payload: { id: '{{lead_id}}' } }],
        },
        { name: 'descartado', when: '', steps: [{ kind: 'ignore' }] },
        { name: 'dudoso', when: 'no alcanza', steps: [] },
      ],
    },
    {
      kind: 'http',
      url: 'https://eco.test/hooks/1/acme-eco',
      method: 'POST',
      body: { id: '{{lead_id}}' },
      sign: { source: 'acme-eco' },
    },
  ],
})

describe('pasos agente y http', () => {
  it('el agente es un paso por id, y el http lleva con qué firmar', () => {
    expect(canvasPipelineDoc(CLASSIFY, [], { runner: {} }).do).toEqual([
      { agent: 'canvas-p1-1' },
      {
        http: 'https://eco.test/hooks/1/acme-eco',
        method: 'POST',
        body: { id: '{{lead_id}}' },
        sign: 'acme-eco',
      },
    ])
  })

  it('el agente: su prompt, el provider del runner y una ruta por salida', () => {
    expect(canvasAgentDocs(CLASSIFY, 'mac')).toEqual([
      {
        id: 'canvas-p1-1',
        provider: 'mac',
        prompt: 'Clasificá el lead {{lead_id}}',
        routes: {
          calificado: {
            when: 'tiene presupuesto',
            to: [{ emit: 'acme.lead.qualified', payload: { id: '{{lead_id}}' } }],
          },
          descartado: { to: [{ ignore: 'descartado' }] },
          dudoso: { when: 'no alcanza', to: 'end' },
        },
      },
    ])
  })

  it('el provider del paso gana; sin ninguno no se arma', () => {
    const [step] = CLASSIFY.steps
    const own = pipeline({ steps: [{ ...(step as object), provider: 'otro' } as never] })
    expect(canvasAgentDocs(own, 'mac')[0]?.provider).toBe('otro')
    expect(() => canvasAgentDocs(CLASSIFY, undefined)).toThrow(/necesita un provider/)
  })

  it('los emit de las salidas del agente cuentan para el grafo de tipos', () => {
    expect(canvasEdges([CLASSIFY])[0]?.emits).toEqual(['acme.lead.qualified'])
  })
})

const AVISAR: CompositeAction = {
  id: 'avisar',
  name: 'Avisar y anotar',
  description: '',
  params: [
    { name: 'texto', label: 'Texto', type: 'text' },
    { name: 'canal', label: 'Canal', type: 'text', default: 'general' },
  ],
  steps: [
    { kind: 'log', text: '{{params.texto}}' },
    { kind: 'emit', type: 'acme.avisado', payload: { canal: '{{params.canal}}' } },
  ],
}

describe('resolvedPipeline: la entrada', () => {
  it('cada {{input.x}} se vuelve la ruta que mapea; entera conserva el tipo, embebida es texto', () => {
    const resolved = resolvedPipeline(
      pipeline({
        inputs: { pais: 'lead.pais', datos: 'lead' },
        steps: [
          {
            kind: 'action',
            action: 'comment',
            with: { body: 'de {{input.pais}}', d: '{{input.datos}}' },
          },
          {
            kind: 'http',
            url: 'https://acme.test/x',
            method: 'POST',
            body: { p: '{{input.pais}}' },
          },
        ],
        on_error: [{ kind: 'log', text: 'falló {{input.pais}} ({{actor}})' }],
      }),
      [],
    )
    expect(resolved.steps).toEqual([
      { kind: 'action', action: 'comment', with: { body: 'de {{lead.pais}}', d: '{{lead}}' } },
      { kind: 'http', url: 'https://acme.test/x', method: 'POST', body: { p: '{{lead.pais}}' } },
    ])
    expect(resolved.on_error).toEqual([{ kind: 'log', text: 'falló {{lead.pais}} ({{actor}})' }])
  })

  it('el prompt y las salidas de un agente también leen la entrada', () => {
    const resolved = resolvedPipeline(
      pipeline({
        inputs: { pais: 'lead.pais' },
        steps: [
          {
            kind: 'agent',
            prompt: 'clasificá un lead de {{input.pais}}',
            exits: [{ name: 'ok', when: '', steps: [{ kind: 'log', text: '{{input.pais}}' }] }],
          },
        ],
      }),
      [],
    )
    const [agent] = canvasAgentDocs(resolved, 'mac')
    expect(agent?.prompt).toBe('clasificá un lead de {{lead.pais}}')
    expect(agent?.routes).toEqual({ ok: { to: [{ log: '{{lead.pais}}' }] } })
  })

  it('un {{input.x}} sin mapeo rompe la carga diciendo cuál', () => {
    expect(() =>
      resolvedPipeline(pipeline({ steps: [{ kind: 'log', text: '{{input.pais}}' }] }), []),
    ).toThrow('usa {{input.pais}} y la pipeline no lo mapea')
  })
})

describe('resolvedPipeline: la acción compuesta', () => {
  it('se expande en sus pasos con sus parámetros: el dado o el de por defecto', () => {
    const resolved = resolvedPipeline(
      pipeline({ steps: [{ kind: 'composite', id: 'avisar', with: { texto: 'hola' } }] }),
      [AVISAR],
    )
    expect(canvasPipelineDoc(resolved, [], { runner: {} }).do).toEqual([
      { log: 'hola' },
      { emit: 'acme.avisado', payload: { canal: 'general' } },
    ])
  })

  it('primero la compuesta, después la entrada: el with puede leer {{input.x}}', () => {
    const resolved = resolvedPipeline(
      pipeline({
        inputs: { pais: 'lead.pais' },
        steps: [{ kind: 'composite', id: 'avisar', with: { texto: 'lead de {{input.pais}}' } }],
      }),
      [AVISAR],
    )
    expect(resolved.steps[0]).toEqual({ kind: 'log', text: 'lead de {{lead.pais}}' })
  })

  it('también en las salidas de un agente, on_error y on_exhausted', () => {
    const use = { kind: 'composite' as const, id: 'avisar', with: { texto: 't' } }
    const resolved = resolvedPipeline(
      pipeline({
        key: '{{lead_id}}',
        steps: [{ kind: 'agent', prompt: 'p', exits: [{ name: 'ok', when: '', steps: [use] }] }],
        on_error: [use],
        max_runs: { max: 1, on_exhausted: [use] },
      }),
      [AVISAR],
    )
    const step = resolved.steps[0]
    expect(step?.kind === 'agent' ? step.exits[0]?.steps.length : 0).toBe(2)
    expect(resolved.on_error.length).toBe(2)
    expect(resolved.max_runs?.on_exhausted.length).toBe(2)
  })

  it('un parámetro sin valor (vacío no cuenta) o un id inexistente rompen la carga', () => {
    const using = (id: string, texto: string) =>
      pipeline({ steps: [{ kind: 'composite', id, with: { texto } }] })
    expect(() => resolvedPipeline(using('avisar', ''), [AVISAR])).toThrow(
      '«Avisar y anotar» necesita un valor para «Texto»',
    )
    expect(() => resolvedPipeline(using('nada', 'x'), [AVISAR])).toThrow(
      'usa "nada", que no es una acción compuesta',
    )
  })

  it('el grafo de tipos ve los emit de una compuesta expandida', () => {
    const p = pipeline({ steps: [{ kind: 'composite', id: 'avisar', with: { texto: 'x' } }] })
    expect(canvasEdges([p], [AVISAR])).toEqual([
      { pipelineId: 'p1', on: ['a'], emits: ['acme.avisado'] },
    ])
    // Sin la compuesta no hay qué expandir: no rompe el grafo.
    expect(canvasEdges([p])).toEqual([{ pipelineId: 'p1', on: ['a'], emits: [] }])
  })
})
