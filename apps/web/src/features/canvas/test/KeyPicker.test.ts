import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import KeyPicker from '../KeyPicker.vue'

const FIELDS = [
  { path: 'issue.number', label: 'issue.number', type: 'number' },
  { path: 'comment.body', label: 'comment.body', type: 'string' },
  { path: 'issue', label: 'issue', type: 'object' },
]

async function open(props: Record<string, unknown>) {
  const w = mount(KeyPicker, {
    props: { modelValue: undefined, maxRuns: undefined, fields: FIELDS, ...props },
  })
  await w.get('[data-test="key-open"]').trigger('click')
  return w
}

/** Abre el combobox de la clave (si no está abierto) y toca la opción con ese título. */
async function pick(w: Awaited<ReturnType<typeof open>>, title: string) {
  if (!w.find('[role="option"]').exists()) {
    await w.get('[data-test="key-field"] button').trigger('click')
  }
  const option = w.findAll('[role="option"]').find((row) => row.text().includes(title))
  await option?.trigger('mousedown')
  await option?.trigger('click')
}

describe('KeyPicker', () => {
  it('plegada dice la clave y su tope; sin clave, «ninguna» y sin campo de tope', async () => {
    const w = await open({})
    expect(w.get('[data-test="key-summary"]').text()).toBe('ninguna')
    expect(w.find('[data-test="key-max-runs"]').exists()).toBe(false)
  })

  it('ofrece los campos con valor (no los objetos) y elegir uno emite {{campo}}', async () => {
    const w = await open({})
    await w.get('[data-test="key-field"] button').trigger('click')
    const titles = w.findAll('[role="option"]').map((row) => row.text())
    expect(titles.some((t) => t.includes('issue.number'))).toBe(true)
    expect(titles.some((t) => t.startsWith('issue') && !t.includes('.'))).toBe(false)
    await pick(w, 'issue.number')
    expect(w.emitted('update:modelValue')?.at(-1)).toEqual(['{{issue.number}}'])
  })

  it('con clave, el tope se escribe entero; vacío o menos de 1 lo quita', async () => {
    const w = await open({ modelValue: '{{issue.number}}' })
    expect(w.get('[data-test="key-summary"]').text()).toBe('issue.number · sin tope')
    const input = w.get('[data-test="key-max-runs"]')
    ;(input.element as HTMLInputElement).value = '2.6'
    await input.trigger('change')
    expect(w.emitted('update:maxRuns')?.at(-1)).toEqual([{ on_exhausted: [], max: 2 }])
    ;(input.element as HTMLInputElement).value = '0'
    await input.trigger('change')
    expect(w.emitted('update:maxRuns')?.at(-1)).toEqual([undefined])
  })

  it('quitar la clave también quita el tope: sin clave el runner no tiene qué contar', async () => {
    const w = await open({ modelValue: '{{issue.number}}', maxRuns: { max: 1, on_exhausted: [] } })
    await pick(w, 'Sin clave')
    expect(w.emitted('update:modelValue')?.at(-1)).toEqual([undefined])
    expect(w.emitted('update:maxRuns')?.at(-1)).toEqual([undefined])
  })
})
