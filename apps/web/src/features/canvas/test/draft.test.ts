import type { CanvasPipeline } from '@ia-flow/shared'
import { describe, expect, it } from 'vitest'
import { missing, newDraft, toDraft, toInput } from '../draft'
import { blank, kindsFor, title } from '../steps'

const PIPELINE: CanvasPipeline = {
  id: 'p1',
  name: 'Clasificar lead',
  on: 'acme.lead_created',
  uses: [],
  when: [],
  steps: [
    {
      kind: 'agent',
      prompt: 'Clasifica el lead {{name}}',
      provider: 'codex',
      exits: [
        {
          name: 'calificado',
          when: 'tiene presupuesto',
          steps: [{ kind: 'emit', type: 'acme.lead.qualified' }],
        },
      ],
    },
    {
      kind: 'http',
      url: 'https://api.acme.dev/leads',
      method: 'POST',
      body: { id: '{{id}}' },
      sign: { source: 'acme-eco' },
    },
  ],
  on_error: [],
  emits: [{ type: 'acme.lead.qualified', fields: [{ path: 'id', type: 'string' }] }],
  enabled: true,
  created_at: '',
  updated_at: '',
}

describe('draft: repos (T45)', () => {
  it('una pipeline de un runner sin repos queda con []; los tildados vuelven en el input', () => {
    expect(toDraft(PIPELINE).repos).toEqual([])
    expect(toInput(toDraft({ ...PIPELINE, repos: ['acme/api'] })).repos).toEqual(['acme/api'])
  })

  it('acotar a repos pide un evento de GitHub', () => {
    const draft = toDraft({ ...PIPELINE, repos: ['acme/api'] })
    expect(missing(draft)).toContain('un evento de GitHub para acotar a repos')
    expect(missing({ ...draft, on: 'github.issues' })).not.toContain(
      'un evento de GitHub para acotar a repos',
    )
  })
})

describe('draft', () => {
  it('conserva emits, el agente y el http de ida y vuelta', () => {
    const input = toInput(toDraft(PIPELINE))
    expect(input.emits).toEqual(PIPELINE.emits)
    expect(input.steps).toEqual(PIPELINE.steps)
    expect(missing(toDraft(PIPELINE))).toEqual([])
  })

  it('una pipeline de un runner sin emits queda con emits vacío', () => {
    const { emits: _emits, ...old } = PIPELINE
    expect(toDraft(old as CanvasPipeline).emits).toEqual([])
    expect(newDraft([]).emits).toEqual([])
  })

  it('dice lo que falta en un agente, sus salidas y un http', () => {
    const draft = toDraft({
      ...PIPELINE,
      steps: [
        {
          kind: 'agent',
          prompt: ' ',
          exits: [
            { name: '', when: '', steps: [] },
            { name: 'ok', when: '', steps: [{ kind: 'http', url: '', method: 'POST' }] },
          ],
        },
        { kind: 'agent', prompt: 'p', exits: [] },
      ],
    })
    expect(missing(draft)).toEqual([
      'prompt del paso 1',
      'nombre de la salida 1 del paso 1',
      'URL del paso 1 de la salida ok del paso 1',
      'una salida del paso 2',
    ])
  })
  it('conserva la entrada y el paso compuesto; un runner sin inputs queda con {}', () => {
    const withBoth = {
      ...PIPELINE,
      inputs: { pais: 'lead.pais' },
      steps: [{ kind: 'composite' as const, id: 'avisar', with: { texto: 'de {{input.pais}}' } }],
    }
    const input = toInput(toDraft(withBoth))
    expect(input.inputs).toEqual({ pais: 'lead.pais' })
    expect(input.steps).toEqual(withBoth.steps)
    const { inputs: _inputs, ...old } = withBoth
    expect(toDraft(old as CanvasPipeline).inputs).toEqual({})
    expect(newDraft([]).inputs).toEqual({})
  })

  it('dice lo que falta en una compuesta y en la entrada', () => {
    const avisar = {
      id: 'avisar',
      name: 'Avisar',
      description: '',
      params: [
        { name: 'texto', label: 'Texto', type: 'text' as const },
        { name: 'canal', label: 'Canal', type: 'text' as const, default: 'general' },
      ],
      steps: [{ kind: 'log' as const, text: '{{params.texto}}' }],
    }
    const draft = toDraft({
      ...PIPELINE,
      inputs: { Pais: 'lead.pais' },
      steps: [
        { kind: 'composite', id: '', with: {} },
        { kind: 'composite', id: 'avisar', with: { texto: '' } },
        { kind: 'composite', id: 'avisar', with: { texto: 'hola' } },
      ],
    })
    expect(missing(draft, [avisar])).toEqual([
      'nombre y campo de cada entrada',
      'acción compuesta del paso 1',
      'Texto del paso 2',
    ])
  })
})

describe('steps: la acción compuesta', () => {
  it('se ofrece sólo si hay compuestas; nace vacía y su cabecera es su id', () => {
    expect(kindsFor(false)).not.toContain('composite')
    expect(kindsFor(true, true)).toEqual(['action', 'http', 'emit', 'log', 'ignore', 'composite'])
    expect(blank('composite')).toEqual({ kind: 'composite', id: '', with: {} })
    expect(title({ kind: 'composite', id: 'avisar', with: {} }, 'ok')).toBe('avisar')
  })
})
