import { describe, expect, it } from 'bun:test'
import type { CanvasPipeline, CompositeAction } from '@ia-flow/shared'
import {
  compositeProblems,
  compositeUsedBy,
  expandComposites,
  expandLeaves,
} from './compositeActions.js'

const AVISAR: CompositeAction = {
  id: 'avisar',
  name: 'Avisar y anotar',
  description: '',
  params: [
    { name: 'texto', label: 'Texto', type: 'text' },
    { name: 'paises', label: 'Países', type: 'list', default: ['CO'] },
  ],
  steps: [
    { kind: 'log', text: '{{params.texto}} ({{actor}})' },
    { kind: 'action', action: 'tag', with: { paises: '{{params.paises}}' } },
  ],
}

const pipeline = (over: Partial<CanvasPipeline> = {}): CanvasPipeline => ({
  id: 'p1',
  name: 'Lead nuevo',
  on: 'acme.lead_created',
  inputs: {},
  uses: [],
  when: [],
  steps: [{ kind: 'log', text: 'x' }],
  on_error: [],
  emits: [],
  enabled: true,
  created_at: '',
  updated_at: '',
  ...over,
})

const use = (id: string, given: Record<string, string | string[]> = {}) => ({
  kind: 'composite' as const,
  id,
  with: given,
})

describe('expandLeaves', () => {
  it('reemplaza la compuesta por sus pasos: el valor dado, o el default (entero, conserva la lista)', () => {
    expect(expandLeaves([use('avisar', { texto: 'hola' })], [AVISAR])).toEqual([
      { kind: 'log', text: 'hola ({{actor}})' },
      { kind: 'action', action: 'tag', with: { paises: ['CO'] } },
    ])
  })

  it('un valor vacío no cuenta como dado: usa el default', () => {
    const [, tag] = expandLeaves([use('avisar', { texto: 't', paises: [] })], [AVISAR])
    expect(tag).toEqual({ kind: 'action', action: 'tag', with: { paises: ['CO'] } })
  })

  it('sin valor ni default, o vacío, rompe diciendo cuál', () => {
    expect(() => expandLeaves([use('avisar')], [AVISAR])).toThrow(
      '«Avisar y anotar» necesita un valor para «Texto»',
    )
    expect(() => expandLeaves([use('avisar', { texto: '' })], [AVISAR])).toThrow('«Texto»')
  })

  it('un id que no existe rompe diciendo cuál', () => {
    expect(() => expandLeaves([use('nada')], [AVISAR])).toThrow(
      'usa "nada", que no es una acción compuesta',
    )
  })

  it('deja los demás pasos como están', () => {
    const log = { kind: 'log' as const, text: '{{params.texto}}' }
    expect(expandLeaves([log], [])).toEqual([log])
  })
})

describe('expandComposites', () => {
  it('expande en los pasos, las salidas de un agente, on_error y on_exhausted', () => {
    const avisar = use('avisar', { texto: 'hola' })
    const out = expandComposites(
      pipeline({
        key: '{{lead.id}}',
        steps: [
          avisar,
          { kind: 'agent', prompt: 'p', exits: [{ name: 'ok', when: '', steps: [avisar] }] },
        ],
        on_error: [avisar],
        max_runs: { max: 1, on_exhausted: [avisar] },
      }),
      [AVISAR],
    )
    expect(out.steps.map((step) => step.kind)).toEqual(['log', 'action', 'agent'])
    const agent = out.steps[2]
    expect(agent?.kind === 'agent' ? agent.exits[0]?.steps.length : 0).toBe(2)
    expect(out.on_error).toHaveLength(2)
    expect(out.max_runs?.on_exhausted).toHaveLength(2)
  })

  it('sin max_runs no lo inventa', () => {
    expect(expandComposites(pipeline(), [AVISAR]).max_runs).toBeUndefined()
  })
})

describe('compositeProblems', () => {
  it('sin problemas cuando declara lo que usa', () => {
    expect(compositeProblems(AVISAR)).toEqual([])
  })

  it('dice el {{params.x}} que no declara y los nombres repetidos', () => {
    expect(
      compositeProblems({
        ...AVISAR,
        params: [
          { name: 'texto', label: 'A', type: 'text' },
          { name: 'texto', label: 'B', type: 'text' },
        ],
      }),
    ).toEqual(['dos parámetros con el mismo nombre', 'usa {{params.paises}}, que no declara'])
  })
})

describe('compositeUsedBy', () => {
  it('cuenta la pipeline que la usa en un paso, en una salida de agente, en on_error o en on_exhausted', () => {
    const avisar = use('avisar')
    const pipelines = [
      pipeline({ id: 'a', name: 'A', steps: [avisar] }),
      pipeline({
        id: 'b',
        name: 'B',
        steps: [{ kind: 'agent', prompt: 'p', exits: [{ name: 'ok', when: '', steps: [avisar] }] }],
      }),
      pipeline({ id: 'c', name: 'C', on_error: [avisar] }),
      pipeline({ id: 'd', name: 'D', key: 'k', max_runs: { max: 1, on_exhausted: [avisar] } }),
      pipeline({ id: 'e', name: 'E', steps: [use('otra')] }),
    ]
    expect(compositeUsedBy('avisar', pipelines)).toEqual([
      { id: 'a', name: 'A' },
      { id: 'b', name: 'B' },
      { id: 'c', name: 'C' },
      { id: 'd', name: 'D' },
    ])
  })
})
