import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import ConditionRows from '../ConditionRows.vue'

describe('ConditionRows', () => {
  it('sin campos conocidos, la ruta se escribe a mano', async () => {
    const wrapper = mount(ConditionRows, {
      props: { conditions: [{ field: '', op: 'contains', value: '/ping' }], fields: [] },
    })
    await wrapper.get('[aria-label="Campo"]').trigger('click')
    await wrapper.get('[data-test="combobox-search"]').setValue('comment.body')
    await wrapper.get('[data-test="combobox-free"]').trigger('click')

    const emitted = wrapper.emitted('update')?.at(-1)?.[0] as { field: string }[]
    expect(emitted[0]?.field).toBe('comment.body')
  })

  it('con campos, se filtran al escribir y cada uno dice su tipo y lo que vale', async () => {
    const wrapper = mount(ConditionRows, {
      props: {
        conditions: [{ field: 'comment.body', op: 'contains', value: '/ping' }],
        fields: [
          {
            path: 'comment.body',
            label: 'Texto del comentario',
            type: 'string',
            hint: 'ej. /ping',
          },
          {
            path: 'action',
            label: 'action',
            type: 'string',
            values: ['created', 'edited'],
            hint: 'created, edited',
          },
        ],
      },
    })
    await wrapper.get('[aria-label="Campo"]').trigger('click')
    await wrapper.get('[data-test="combobox-search"]').setValue('acti')
    const options = wrapper.findAll('[data-test^="option-"]')
    expect(options.map((o) => o.attributes('data-test'))).toEqual(['option-action'])
    expect(options[0]?.text()).toContain('created, edited')
    await options[0]?.trigger('click')
    const emitted = wrapper.emitted('update')?.at(-1)?.[0] as { field: string; op: string }[]
    expect(emitted[0]).toMatchObject({ field: 'action', op: 'contains' })
  })

  it('con valores conocidos, el valor se elige de la lista', async () => {
    const wrapper = mount(ConditionRows, {
      props: {
        conditions: [{ field: 'action', op: 'eq', value: 'created' }],
        fields: [
          { path: 'action', label: 'action', type: 'string', values: ['created', 'edited'] },
        ],
      },
    })
    await wrapper.get('[aria-label="Valor"]').trigger('click')
    await wrapper.get('[data-test="option-edited"]').trigger('click')
    const emitted = wrapper.emitted('update')?.at(-1)?.[0] as { value: unknown }[]
    expect(emitted[0]?.value).toBe('edited')
  })

  it('«+ Condición» y «+ Grupo» nacen sin campo, no con el primero de la lista', async () => {
    const fields = [{ path: 'action', label: 'action', type: 'string', values: ['created'] }]
    const wrapper = mount(ConditionRows, { props: { conditions: [], fields } })
    await wrapper.get('[data-test="add-condition"]').trigger('click')
    expect(wrapper.emitted('update')?.at(-1)?.[0]).toEqual([{ field: '', op: 'eq', value: '' }])
    await wrapper.get('[data-test="add-group"]').trigger('click')
    expect(wrapper.emitted('update')?.at(-1)?.[0]).toEqual([
      { any: [{ field: '', op: 'eq', value: '' }] },
    ])
  })

  it('con valueFields, el valor ofrece las plantillas y una sola queda como texto, no como lista', async () => {
    const wrapper = mount(ConditionRows, {
      props: {
        conditions: [{ field: 'pais', op: 'in', value: [] }],
        fields: [],
        valueFields: [{ path: 'params.paises', type: 'lista', hint: 'Países · parámetro' }],
      },
      attachTo: document.body,
    })
    const value = wrapper.get('input[aria-label="Valor"]')
    await value.setValue('{{pa')
    await wrapper.get('[data-test="template-params.paises"]').trigger('click')
    expect(wrapper.emitted('update')).toBeUndefined()

    await value.trigger('focusout')
    const emitted = wrapper.emitted('update')?.at(-1)?.[0] as { value: unknown }[]
    expect(emitted[0]?.value).toBe('{{params.paises}}')
    wrapper.unmount()
  })

  it('con valueFields, una lista escrita se guarda al salir del campo, sin comerse la coma', async () => {
    const wrapper = mount(ConditionRows, {
      props: {
        conditions: [{ field: 'pais', op: 'in', value: [] }],
        fields: [],
        valueFields: [{ path: 'params.paises' }],
      },
    })
    const value = wrapper.get('input[aria-label="Valor"]')
    await value.setValue('CO, ')
    expect((value.element as HTMLInputElement).value).toBe('CO, ')
    await value.setValue('CO, MX')
    await value.trigger('focusout')
    const emitted = wrapper.emitted('update')?.at(-1)?.[0] as { value: unknown }[]
    expect(emitted[0]?.value).toEqual(['CO', 'MX'])
  })
})
