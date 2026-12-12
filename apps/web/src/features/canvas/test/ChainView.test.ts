import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const api = vi.hoisted(() => ({ getChain: vi.fn(), getPipelines: vi.fn() }))
vi.mock('@/features/canvas/api', () => api)

import ChainView from '../ChainView.vue'

const entry = (id: string, type: string, depth: number, decisions: object[]) => ({
  id,
  type,
  depth,
  occurred_at: '2026-12-12T00:00:00.000Z',
  summary: {},
  outcome: 'dispatched',
  decisions,
})

describe('ChainView', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    api.getPipelines.mockResolvedValue({
      pipelines: [
        { id: 'a', name: 'Ping' },
        { id: 'b', name: 'Pong' },
      ],
      inMemory: false,
    })
  })

  it('muestra la cadena con su profundidad, qué hizo cada pipeline y el costo', async () => {
    api.getChain.mockResolvedValue({
      origin_id: 'e1',
      cost_usd: 0,
      events: [
        entry('e1', 'github.issue_comment', 0, [
          { pipeline_id: 'canvas-a', source_id: 'canvas', verdict: 'ran' },
        ]),
        entry('e2', 'sandbox.ping', 1, [
          {
            pipeline_id: 'canvas-b',
            source_id: 'canvas',
            verdict: 'mismatch',
            reason: 'tope de profundidad (0, de la org): el evento está en 1',
          },
        ]),
      ],
    })
    const w = mount(ChainView, { props: { installation: '7', origin: 'e1' } })
    await flushPromises()
    expect(api.getChain).toHaveBeenCalledWith('7', 'e1')
    expect(w.get('[data-test="chain-0"]').text()).toContain('«Ping»: corrió')
    expect(w.get('[data-test="chain-1"]').text()).toContain(
      '«Pong»: no corrió · tope de profundidad (0, de la org)',
    )
    expect(w.get('[data-test="chain-cost"]').text()).toBe('Costo acumulado del origin: US$ 0.00')
  })

  it('dice el error si no se pudo leer', async () => {
    api.getChain.mockRejectedValue(new Error('se cayó'))
    const w = mount(ChainView, { props: { installation: '7', origin: 'e1' } })
    await flushPromises()
    expect(w.get('[role="alert"]').text()).toContain('se cayó')
  })
})
