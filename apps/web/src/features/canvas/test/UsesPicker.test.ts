import type { SavedCondition } from '@ia-flow/shared'
import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import UsesPicker from '../UsesPicker.vue'

const base = { description: '', proposed: [], caveats: [], seeded: false }
const NOT_ECHO: SavedCondition = {
  ...base,
  id: 'not-echo',
  name: 'No es eco',
  when: [{ field: 'actor', op: 'neq', value: '{{runner.bot}}' }],
  params: [],
}
const PAIS: SavedCondition = {
  ...base,
  id: 'pais-en',
  name: 'País en la lista',
  when: [{ field: 'pais', op: 'in', value: '{{params.paises}}' }],
  params: [
    { name: 'paises', label: 'Países', type: 'list', default: ['CO', 'MX'] },
    { name: 'minimo', label: 'Mínimo', type: 'number' },
  ],
}

function mounted(modelValue: unknown[] = []) {
  return mount(UsesPicker, {
    props: { conditions: [NOT_ECHO, PAIS], modelValue: modelValue as never, bot: 'bot' },
  })
}

describe('UsesPicker', () => {
  it('una condición sin parámetros se usa por su id', async () => {
    const w = mounted()
    await w.get('[data-test="uses-not-echo"]').setValue(true)
    expect(w.emitted('update:modelValue')?.[0]).toEqual([['not-echo']])
  })

  it('los parámetros salen al desplegar, con el default de placeholder', async () => {
    const w = mounted()
    expect(w.find('[data-test="param-input-pais-en-paises"]').exists()).toBe(false)
    await w.get('[data-test="uses-open-pais-en"]').trigger('click')
    expect(w.get('[data-test="param-input-pais-en-paises"]').attributes('placeholder')).toBe(
      'CO, MX',
    )
  })

  it('una lista separada por comas se emite como { id, with } con string[]', async () => {
    const w = mounted()
    await w.get('[data-test="uses-open-pais-en"]').trigger('click')
    const input = w.get('[data-test="param-input-pais-en-paises"]')
    ;(input.element as HTMLInputElement).value = 'CO, AR ,'
    await input.trigger('change')
    expect(w.emitted('update:modelValue')?.[0]).toEqual([
      [{ id: 'pais-en', with: { paises: ['CO', 'AR'] } }],
    ])
  })

  it('un número se emite como número y vaciarlo vuelve al id solo', async () => {
    const w = mounted([{ id: 'pais-en', with: { minimo: 3 } }])
    await w.get('[data-test="uses-open-pais-en"]').trigger('click')
    const input = w.get('[data-test="param-input-pais-en-minimo"]')
    expect((input.element as HTMLInputElement).value).toBe('3')
    ;(input.element as HTMLInputElement).value = ''
    await input.trigger('change')
    expect(w.emitted('update:modelValue')?.[0]).toEqual([['pais-en']])
  })

  it('apagar una condición con valores la quita', async () => {
    const w = mounted([{ id: 'pais-en', with: { minimo: 3 } }, 'not-echo'])
    await w.get('[data-test="uses-pais-en"]').setValue(false)
    expect(w.emitted('update:modelValue')?.[0]).toEqual([['not-echo']])
  })
})
