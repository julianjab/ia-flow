import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import CompositeStep from '../CompositeStep.vue'

const COMPOSITES = [
  {
    id: 'avisar',
    name: 'Avisar y anotar',
    description: 'Deja una nota',
    params: [
      { name: 'texto', label: 'Texto', type: 'text' as const },
      { name: 'paises', label: 'Países', type: 'list' as const, default: ['CO'] },
    ],
    steps: [{ kind: 'log' as const, text: '{{params.texto}}' }],
  },
]

const mountStep = (step: { kind: 'composite'; id: string; with: Record<string, unknown> }) =>
  mount(CompositeStep, {
    props: { step: step as never, composites: COMPOSITES, idPrefix: 'x', dt: 'step-0' },
  })
const last = (w: ReturnType<typeof mountStep>) => w.emitted('update')?.at(-1)?.[0]

describe('CompositeStep', () => {
  it('elegir una compuesta emite su id sin valores', async () => {
    const w = mountStep({ kind: 'composite', id: '', with: {} })
    expect(w.find('[data-test="step-0-param-texto"]').exists()).toBe(false)
    await w.get('[data-test="step-0-composite"] button').trigger('click')
    await w.get('[data-test="option-avisar"]').trigger('click')
    expect(last(w)).toEqual({ kind: 'composite', id: 'avisar', with: {} })
  })

  it('un control por parámetro, con el default de placeholder; una lista va separada por comas', async () => {
    const w = mountStep({ kind: 'composite', id: 'avisar', with: {} })
    const paises = w.get('[data-test="step-0-param-input-paises"]')
    expect(paises.attributes('placeholder')).toBe('CO')
    expect(w.get('[data-test="step-0-param-input-texto"]').attributes('placeholder')).toBe(
      'Obligatorio',
    )
    ;(paises.element as HTMLInputElement).value = 'CO, MX'
    await paises.trigger('change')
    expect(last(w)).toEqual({ kind: 'composite', id: 'avisar', with: { paises: ['CO', 'MX'] } })
  })

  it('vaciar un valor lo quita (vuelve al default)', async () => {
    const w = mountStep({ kind: 'composite', id: 'avisar', with: { texto: 'hola {{input.pais}}' } })
    const texto = w.get('[data-test="step-0-param-input-texto"]')
    expect((texto.element as HTMLInputElement).value).toBe('hola {{input.pais}}')
    ;(texto.element as HTMLInputElement).value = ' '
    await texto.trigger('change')
    expect(last(w)).toEqual({ kind: 'composite', id: 'avisar', with: {} })
  })
})
