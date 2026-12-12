import { describe, expect, it } from 'bun:test'
import type { CanvasPipeline } from '@ia-flow/shared'
import { mapInputs } from './canvasInputs.js'

const pipeline = (over: Partial<CanvasPipeline> = {}): CanvasPipeline => ({
  id: 'p1',
  name: 'Lead nuevo',
  on: 'acme.lead_created',
  inputs: { pais: 'lead.pais', lead: 'lead' },
  uses: [],
  when: [],
  steps: [],
  on_error: [],
  emits: [],
  enabled: true,
  created_at: '',
  updated_at: '',
  ...over,
})

describe('mapInputs', () => {
  it('una plantilla entera sigue entera (conserva su tipo al correr); embebida, es texto', () => {
    const out = mapInputs(
      pipeline({
        steps: [
          { kind: 'action', action: 'tag', with: { datos: '{{input.lead}}' } },
          { kind: 'log', text: 'lead de {{input.pais}} para {{actor}}' },
        ],
      }),
    )
    expect(out.steps).toEqual([
      { kind: 'action', action: 'tag', with: { datos: '{{lead}}' } },
      { kind: 'log', text: 'lead de {{lead.pais}} para {{actor}}' },
    ])
  })

  it('también en on_error, on_exhausted, el prompt y las salidas de un agente', () => {
    const out = mapInputs(
      pipeline({
        key: '{{lead.id}}',
        steps: [
          {
            kind: 'agent',
            prompt: 'de {{input.pais}}',
            exits: [{ name: 'ok', when: '', steps: [{ kind: 'log', text: '{{input.pais}}' }] }],
          },
        ],
        on_error: [{ kind: 'log', text: '{{input.pais}}' }],
        max_runs: { max: 1, on_exhausted: [{ kind: 'log', text: '{{input.pais}}' }] },
      }),
    )
    expect(out.steps[0]).toMatchObject({
      prompt: 'de {{lead.pais}}',
      exits: [{ steps: [{ kind: 'log', text: '{{lead.pais}}' }] }],
    })
    expect(out.on_error).toEqual([{ kind: 'log', text: '{{lead.pais}}' }])
    expect(out.max_runs?.on_exhausted).toEqual([{ kind: 'log', text: '{{lead.pais}}' }])
  })

  it('no toca el when ni la clave', () => {
    const when = [{ field: 'lead.pais', op: 'eq' as const, value: '{{input.pais}}' }]
    const out = mapInputs(pipeline({ when, key: '{{input.pais}}' }))
    expect(out.when).toEqual(when)
    expect(out.key).toBe('{{input.pais}}')
  })

  it('un {{input.x}} sin mapeo rompe la carga diciendo cuál', () => {
    expect(() =>
      mapInputs(pipeline({ inputs: {}, steps: [{ kind: 'log', text: 'x {{input.pais}}' }] })),
    ).toThrow('usa {{input.pais}} y la pipeline no lo mapea')
  })
})
