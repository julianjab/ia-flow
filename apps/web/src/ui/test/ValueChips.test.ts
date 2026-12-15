import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import HintIcon from '../HintIcon.vue'
import ValueChips from '../ValueChips.vue'

describe('ValueChips', () => {
  it('agrega con Enter, sin repetir, y quita con ×', async () => {
    const w = mount(ValueChips, { props: { values: ['Build'], label: 'Valores' } })
    const input = w.get('input')
    await input.setValue('Review')
    await input.trigger('keydown.enter')
    expect(w.emitted('change')).toEqual([[['Build', 'Review']]])
    await input.setValue('Build')
    await input.trigger('keydown.enter')
    expect(w.emitted('change')).toHaveLength(1)
    await w.get('button[aria-label="Quitar Build"]').trigger('click')
    expect(w.emitted('change')?.at(-1)).toEqual([[]])
  })
})

describe('HintIcon', () => {
  it('abre su texto en flujo, enlazado al botón', async () => {
    const w = mount(HintIcon, {
      props: { control: 'Salidas', text: 'Al terminar, el agente elige una.' },
    })
    const button = w.get('button')
    expect(button.attributes('aria-label')).toBe('Ayuda: Salidas')
    expect(w.find('[role="note"]').exists()).toBe(false)
    await button.trigger('click')
    const note = w.get('[role="note"]')
    expect(note.text()).toBe('Al terminar, el agente elige una.')
    expect(button.attributes('aria-describedby')).toBe(note.attributes('id'))
  })
})
