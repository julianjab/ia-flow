import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import InputsPicker from '../InputsPicker.vue'

const FIELDS = [
  { path: 'lead.pais', label: 'lead.pais', type: 'string' },
  { path: 'lead.email', label: 'lead.email', type: 'string' },
]

async function open(modelValue: Record<string, string>) {
  const w = mount(InputsPicker, { props: { modelValue, fields: FIELDS } })
  await w.get('[data-test="inputs-open"]').trigger('click')
  return w
}
const last = (w: Awaited<ReturnType<typeof open>>) =>
  w.emitted('update:modelValue')?.at(-1)?.[0] as Record<string, string>

describe('InputsPicker', () => {
  it('plegada dice cada nombre con su campo; sin ninguna, «ninguna»', async () => {
    expect((await open({})).get('[data-test="inputs-summary"]').text()).toBe('ninguna')
    const w = await open({ pais: 'lead.pais', email: 'lead.email' })
    expect(w.get('[data-test="inputs-summary"]').text()).toBe(
      'pais ← lead.pais, email ← lead.email',
    )
    expect(w.text()).toContain('{{input.pais}}')
  })

  it('«+ Entrada» agrega una vacía y no deja otra hasta nombrarla', async () => {
    const w = await open({})
    await w.get('[data-test="input-add"]').trigger('click')
    expect(last(w)).toEqual({ '': '' })
    await w.setProps({ modelValue: { '': '' } })
    expect(w.get('[data-test="input-add"]').attributes('disabled')).toBeDefined()
  })

  it('nombrar, elegir el campo del evento y quitar', async () => {
    const w = await open({ '': '' })
    const name = w.get('[data-test="input-name-0"]')
    ;(name.element as HTMLInputElement).value = 'pais'
    await name.trigger('change')
    expect(last(w)).toEqual({ pais: '' })

    await w.setProps({ modelValue: { pais: '' } })
    await w.get('[data-test="input-path-0"] button').trigger('click')
    await w.get('[data-test="option-lead.pais"]').trigger('click')
    expect(last(w)).toEqual({ pais: 'lead.pais' })

    await w.get('[data-test="input-remove-0"]').trigger('click')
    expect(last(w)).toEqual({})
  })

  it('un nombre que no sirve lo dice', async () => {
    const w = await open({ País: 'lead.pais' })
    expect(w.text()).toContain('Minúsculas, dígitos y _')
  })
})
