import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import ToggleSwitch from '../ToggleSwitch.vue'

describe('ToggleSwitch', () => {
  it('es un switch con su estado y su etiqueta, y emite el contrario', async () => {
    const w = mount(ToggleSwitch, { props: { checked: false, label: 'Apagado' } })
    const button = w.get('[role="switch"]')
    expect(button.attributes('aria-checked')).toBe('false')
    expect(button.text()).toBe('Apagado')
    await button.trigger('click')
    expect(w.emitted('change')).toEqual([[true]])
  })

  it('deshabilitado no emite', async () => {
    const w = mount(ToggleSwitch, { props: { checked: true, label: 'Prendido', disabled: true } })
    await w.get('[role="switch"]').trigger('click')
    expect(w.emitted('change')).toBeUndefined()
  })
})
