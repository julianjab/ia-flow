import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import SaveAsCondition from '../SaveAsCondition.vue'

const events = [
  {
    type: 'task.column',
    origin: 'task' as const,
    label: 'Llega a la columna',
    phrase: '',
    fields: [{ path: 'assignee', type: 'string' as const }],
    open: false,
    samples_count: 0,
  },
]

describe('SaveAsCondition', () => {
  it('una nueva: el id sale del nombre, con lo que vale y la condición', async () => {
    const w = mount(SaveAsCondition, { props: { events, saved: [], taken: [] } })
    await w.get('[data-test="condition-name"]').setValue('Tarea con dueño')
    expect(w.text()).toContain('tarea-con-dueno')
    expect(w.get('[data-test="save-condition"]').attributes('disabled')).toBeDefined()
    await w.findAll('.filter-chip')[0]?.trigger('click')
    await w
      .findAll('button')
      .find((b) => b.text() === '+ Condición')
      ?.trigger('click')
    await w.get('select[aria-label="Campo"]').setValue('assignee')
    await w.get('select[aria-label="Comparación"]').setValue('exists')
    await w.get('[data-test="save-condition"]').trigger('click')
    expect(w.emitted('save')).toEqual([
      [
        'tarea-con-dueno',
        { field: 'assignee', op: 'exists', id: 'tarea-con-dueno', on: ['task.column'] },
      ],
    ])
  })

  it('no deja repetir un nombre', async () => {
    const w = mount(SaveAsCondition, { props: { events, saved: ['owned'], taken: ['owned'] } })
    await w.get('[data-test="condition-name"]').setValue('owned')
    expect(w.text()).toContain('Ya hay una con ese nombre.')
  })

  it('abierta, edita la que está con su id', async () => {
    const doc = { id: 'owned', description: 'Con dueño', field: 'assignee', op: 'exists' }
    const w = mount(SaveAsCondition, { props: { doc, events, saved: ['owned'], taken: ['owned'] } })
    expect(w.get('[data-test="condition-name"]').attributes('readonly')).toBeDefined()
    await w.get('[data-test="save-condition"]').trigger('click')
    expect(w.emitted('save')).toEqual([
      ['owned', { field: 'assignee', op: 'exists', id: 'owned', description: 'Con dueño' }],
    ])
  })
})
