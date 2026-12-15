import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import PolicyBlock from '../PolicyBlock.vue'

function render(doc: Record<string, unknown>) {
  return mount(PolicyBlock, { props: { doc, policies: ['tres-veces'], agents: [], actions: [] } })
}

const lastPatch = (w: ReturnType<typeof render>) => w.emitted('patch')?.at(-1)?.[0]

describe('PolicyBlock', () => {
  it('elige unos topes guardados, o ninguno', async () => {
    const w = render({ id: 'r', on: [], do: [] })
    await w.get('select').setValue('tres-veces')
    expect(lastPatch(w)).toEqual({ policy: 'tres-veces' })
    await w.get('select').setValue('')
    expect(lastPatch(w)).toEqual({ policy: undefined })
  })

  it('prende el máximo de corridas y cambia sus veces', async () => {
    const w = render({ id: 'r' })
    await w.findAll('[role="switch"]')[0]?.trigger('click')
    expect(lastPatch(w)).toEqual({ maxRuns: { max: 3 } })
    const on = render({ id: 'r', maxRuns: { max: 3 } })
    await on.get('input[type="number"]').setValue('5')
    expect(lastPatch(on)).toEqual({ maxRuns: { max: 5 } })
  })

  it('si ya corre: elegir pisa la política; tocar la elegida la devuelve', async () => {
    const w = render({ id: 'r', ifRunning: 'wait' })
    const radio = (label: string) => w.findAll('[role="radio"]').find((b) => b.text() === label)
    await radio('Corta')?.trigger('click')
    expect(lastPatch(w)).toEqual({ ifRunning: 'interrupt' })
    await radio('Espera')?.trigger('click')
    expect(lastPatch(w)).toEqual({ ifRunning: undefined })
  })

  it('«Guardar como…» se lleva lo suelto con un nombre', async () => {
    const w = render({ id: 'r', maxRuns: { max: 2 }, exclusive: true, policy: 'otra' })
    await w
      .findAll('button')
      .find((b) => b.text() === 'Guardar como…')
      ?.trigger('click')
    await w.get('input[aria-label="Nombre de los topes"]').setValue('Dos y sola')
    await w.get('[data-test="save-policy"]').trigger('click')
    expect(w.emitted('save-as')).toEqual([['dos-y-sola', { maxRuns: { max: 2 }, exclusive: true }]])
  })
})
