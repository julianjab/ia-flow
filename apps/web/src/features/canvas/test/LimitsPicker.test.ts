import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import LimitsPicker from '../LimitsPicker.vue'

async function open(props: Record<string, unknown>) {
  const w = mount(LimitsPicker, { props: { idPrefix: 'x', ...props } })
  await w.get('[data-test="x-limits-open"]').trigger('click')
  return w
}

async function type(w: Awaited<ReturnType<typeof open>>, test: string, value: string) {
  const input = w.get(`[data-test="${test}"]`)
  ;(input.element as HTMLInputElement).value = value
  await input.trigger('change')
}

describe('LimitsPicker', () => {
  it('en la org, vacío es «sin tope»', async () => {
    const w = await open({ modelValue: undefined })
    expect(w.get('[data-test="x-limits-summary"]').text()).toBe('sin tope')
    expect(w.get('[data-test="x-max-cost"]').attributes('placeholder')).toBe('sin tope')
    expect(w.text()).toContain('Vacío = sin tope.')
  })

  it('emite el tope escrito, entero en la profundidad', async () => {
    const w = await open({ modelValue: { max_cost_per_origin: 5 } })
    await type(w, 'x-max-depth', '2.7')
    expect(w.emitted('update:modelValue')?.at(-1)).toEqual([
      { max_cost_per_origin: 5, max_depth: 2 },
    ])
  })

  it('borrar el último tope deja `undefined`; uno negativo no cuenta', async () => {
    const w = await open({ modelValue: { max_depth: 1 } })
    await type(w, 'x-max-depth', '')
    expect(w.emitted('update:modelValue')?.at(-1)).toEqual([undefined])
    await type(w, 'x-max-cost', '-3')
    expect(w.emitted('update:modelValue')?.at(-1)).toEqual([{ max_depth: 1 }])
  })

  it('en una pipeline, el placeholder dice el de la org', async () => {
    const w = await open({ modelValue: undefined, org: { max_cost_per_origin: 3 } })
    expect(w.get('[data-test="x-max-cost"]').attributes('placeholder')).toBe('org: 3')
    expect(w.get('[data-test="x-max-depth"]').attributes('placeholder')).toBe('org: sin tope')
    expect(w.get('[data-test="x-limits-summary"]').text()).toBe('los de la org: US$ 3 por origin')
  })
})
