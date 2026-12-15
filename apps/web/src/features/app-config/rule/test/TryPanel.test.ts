import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/composables/useServerTarget', () => ({
  serverTarget: () => ({ base: 'https://runner.example' }),
}))

import { useRuleStore } from '../../ruleStore'
import TryPanel from '../TryPanel.vue'

const sample = {
  type: 'task.column',
  recorded_at: new Date().toISOString(),
  payload: { author: 'marta', number: 142 },
}

function setup(decision: Record<string, unknown> | null, extra: Record<string, unknown> = {}) {
  const rules = useRuleStore()
  rules.draft = { id: 'review', on: ['task.column'], do: [], ...extra }
  rules.samples = { 'task.column': [sample] }
  vi.spyOn(rules, 'loadSamples').mockResolvedValue()
  vi.spyOn(rules, 'tryWith').mockResolvedValue({
    against: 'draft',
    event: { type: 'task.column', payload: {} },
    paused: false,
    decisions: decision ? [decision as never] : [],
  })
  return rules
}

beforeEach(() => setActivePinia(createPinia()))

describe('TryPanel', () => {
  it('una muestra que corre: el veredicto y sus pasos', async () => {
    const rules = setup({
      flow_id: 'review',
      verdict: 'ran',
      steps: [{ id: 'reviewer', type: 'agent' }],
    })
    const w = mount(TryPanel)
    expect(w.get('[data-test="sample"]').text()).toContain('marta · #142')
    await w.get('[data-test="sample"]').trigger('click')
    await flushPromises()
    expect(rules.tryWith).toHaveBeenCalledWith('task.column', 0)
    expect(w.get('[data-test="try-result"]').text()).toContain('✓ Corre la regla')
    expect(w.text()).toContain('reviewer')
  })

  it('una que no pasa dice por qué; con IA decide, avisa que no se le pregunta', async () => {
    setup(
      { flow_id: 'review', verdict: 'mismatch', reason: 'column no es Review' },
      { whenText: '¿?' },
    )
    const w = mount(TryPanel)
    await w.get('[data-test="sample"]').trigger('click')
    await flushPromises()
    expect(w.text()).toContain('✗ No corre: column no es Review')
    expect(w.text()).not.toContain('la prueba no le pregunta')
  })

  it('tapada por una exclusiva: corre otra', async () => {
    setup({ flow_id: 'review', verdict: 'lost_to_exclusive' })
    const w = mount(TryPanel)
    await w.get('[data-test="sample"]').trigger('click')
    await flushPromises()
    expect(w.text()).toContain('Corre otra')
  })
})
