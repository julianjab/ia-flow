import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import Combobox from '../Combobox.vue'

const OPTIONS = [
  {
    value: 'comment',
    title: 'comment',
    chip: 'escribe',
    keep: 'requiere un issue o PR',
    rest: 'Comenta',
  },
  { value: 'pr_checks', title: 'pr_checks', chip: 'lee', disabled: true },
  { value: 'slack_post_message', title: 'slack_post_message', chip: 'escribe' },
]

function render(props: Record<string, unknown> = {}) {
  return mount(Combobox, {
    props: { options: OPTIONS, modelValue: 'comment', label: 'Acción', ...props },
    attachTo: document.body,
  })
}

describe('Combobox', () => {
  it('cerrado dice lo elegido; abierto, una fila de dos líneas por opción', async () => {
    const w = render()
    expect(w.get('[data-test="combobox"]').text()).toContain('comment')
    expect(w.find('[role="listbox"]').exists()).toBe(false)
    await w.get('[data-test="combobox"]').trigger('click')
    const first = w.get('[data-test="option-comment"]')
    expect(first.text()).toContain('escribe')
    expect(first.text()).toContain('requiere un issue o PR')
    expect(first.attributes('aria-selected')).toBe('true')
    w.unmount()
  })

  it('una sola caja: al abrir, la línea 1 es el input con el valor como texto, todo seleccionado', async () => {
    const w = render()
    expect(w.findAll('input')).toHaveLength(0)
    expect(w.get('[data-test="combobox"]').text()).toContain('requiere un issue o PR')
    await w.get('[data-test="combobox"]').trigger('click')
    expect(w.find('[data-test="combobox"]').exists()).toBe(false)
    const inputs = w.findAll('input')
    expect(inputs).toHaveLength(1)
    const input = inputs[0]?.element as HTMLInputElement
    expect(input.value).toBe('comment')
    expect([input.selectionStart, input.selectionEnd]).toEqual([0, 'comment'.length])
    expect(document.activeElement).toBe(input)
    // La línea 2 y el ▾ siguen a la vista, con la misma caja de dos líneas.
    expect(w.get('[data-test="combobox-sub"]').text()).toContain('requiere un issue o PR')
    expect(w.get('.cb__box').classes()).toContain('cb__box--two')
    expect(w.find('.cb__box .cb__caret').exists()).toBe(true)
    // Sin escribir, no filtra: están todas.
    expect(w.findAll('[data-test^="option-"]')).toHaveLength(3)
    w.unmount()
  })

  it('al filtrar, la línea 2 dice cuántas coinciden', async () => {
    const w = render()
    await w.get('[data-test="combobox"]').trigger('click')
    await w.get('[data-test="combobox-search"]').setValue('zzz')
    expect(w.get('[data-test="combobox-sub"]').text()).toBe('0 coincidencias')
    await w.get('[data-test="combobox-search"]').setValue('slack')
    expect(w.get('[data-test="combobox-sub"]').text()).toBe('1 coincidencia')
    w.unmount()
  })

  it('cerrar sin elegir (Esc) deja el valor de antes', async () => {
    const w = render()
    await w.get('[data-test="combobox"]').trigger('click')
    await w.get('[data-test="combobox-search"]').setValue('slack')
    await w.get('[data-test="combobox-search"]').trigger('keydown', { key: 'Escape' })
    expect(w.emitted('update:modelValue')).toBeUndefined()
    expect(w.get('[data-test="combobox"]').text()).toContain('comment')
    w.unmount()
  })

  it('filtra al escribir', async () => {
    const w = render()
    await w.get('[data-test="combobox"]').trigger('click')
    await w.get('[data-test="combobox-search"]').setValue('ch')
    expect(w.findAll('[data-test^="option-"]').map((o) => o.attributes('data-test'))).toEqual([
      'option-pr_checks',
    ])
    w.unmount()
  })

  it('elige con el teclado, salteando las deshabilitadas', async () => {
    const w = render({ modelValue: '' })
    await w.get('[data-test="combobox"]').trigger('click')
    const search = w.get('[data-test="combobox-search"]')
    await search.trigger('keydown', { key: 'ArrowDown' })
    await search.trigger('keydown', { key: 'Enter' })
    expect(w.emitted('update:modelValue')?.at(-1)).toEqual(['slack_post_message'])
    expect(w.find('[role="listbox"]').exists()).toBe(false)
    w.unmount()
  })

  it('una deshabilitada no se elige', async () => {
    const w = render()
    await w.get('[data-test="combobox"]').trigger('click')
    await w.get('[data-test="option-pr_checks"]').trigger('click')
    expect(w.emitted('update:modelValue')).toBeUndefined()
    w.unmount()
  })

  it('con `free`, Enter a medio escribir elige lo primero que coincide, no lo escrito', async () => {
    const w = render({ free: true, modelValue: '' })
    await w.get('[data-test="combobox"]').trigger('click')
    const search = w.get('[data-test="combobox-search"]')
    await search.setValue('slack')
    const rows = w.findAll('[role="option"]').map((o) => o.attributes('data-test'))
    expect(rows).toEqual(['option-slack_post_message', 'combobox-free'])
    await search.trigger('keydown', { key: 'Enter' })
    expect(w.emitted('update:modelValue')?.at(-1)).toEqual(['slack_post_message'])
    w.unmount()
  })

  it('con `free`, lo escrito también vale', async () => {
    const w = render({ free: true })
    await w.get('[data-test="combobox"]').trigger('click')
    await w.get('[data-test="combobox-search"]').setValue('mi_accion')
    await w.get('[data-test="combobox-free"]').trigger('click')
    expect(w.emitted('update:modelValue')?.at(-1)).toEqual(['mi_accion'])
    w.unmount()
  })

  it('Escape cierra sin elegir', async () => {
    const w = render()
    await w.get('[data-test="combobox"]').trigger('click')
    await w.get('[data-test="combobox-search"]').trigger('keydown', { key: 'Escape' })
    expect(w.find('[role="listbox"]').exists()).toBe(false)
    expect(w.emitted('update:modelValue')).toBeUndefined()
    w.unmount()
  })
})
