import type { CanvasPipeline } from '@ia-flow/shared'
import { describe, expect, it } from 'vitest'
import { missing, newDraft, toDraft, toInput } from '../draft'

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
})
