import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import SavedStepsEditor from '../SavedStepsEditor.vue'

const render = (props: Record<string, unknown> = {}) =>
  mount(SavedStepsEditor, { props: { taken: ['ask-owner'], agents: [], actions: [], ...props } })

describe('SavedStepsEditor', () => {
  it('unos nuevos: el id sale del nombre y hace falta al menos un paso', async () => {
    const w = render()
    await w.get('[data-test="steps-name"]').setValue('Avisar y terminar')
    expect(w.text()).toContain('avisar-y-terminar')
    expect(w.get('[data-test="save-steps"]').attributes('disabled')).toBeDefined()
    await w
      .findAll('button')
      .find((b) => b.text() === '+ Paso')
      ?.trigger('click')
    await w
      .findAll('.palette__name')
      .find((n) => n.text() === 'Avisar')
      ?.trigger('click')
    await w.get('[data-test="save-steps"]').trigger('click')
    expect(w.emitted('save')).toEqual([
      [
        'avisar-y-terminar',
        { id: 'avisar-y-terminar', name: 'Avisar y terminar', steps: [{ emit: '' }] },
      ],
    ])
  })

  it('no deja repetir un id', async () => {
    const w = render()
    await w.get('[data-test="steps-name"]').setValue('Ask owner')
    expect(w.text()).toContain('Ya hay unos con ese nombre.')
  })

  it('abiertos, se editan con su id aunque cambie el nombre', async () => {
    const doc = { id: 'ask-owner', name: 'Pedir decisión', steps: [{ action: 'comment' }] }
    const w = render({ doc })
    await w.get('[data-test="steps-name"]').setValue('Pedir decisión al owner')
    await w.get('[data-test="save-steps"]').trigger('click')
    expect(w.emitted('save')).toEqual([
      [
        'ask-owner',
        { id: 'ask-owner', name: 'Pedir decisión al owner', steps: [{ action: 'comment' }] },
      ],
    ])
  })
})
