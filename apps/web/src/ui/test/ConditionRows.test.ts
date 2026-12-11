import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import ConditionRows from '../ConditionRows.vue'

describe('ConditionRows', () => {
  it('sin campos conocidos, la ruta se escribe a mano', async () => {
    const wrapper = mount(ConditionRows, {
      props: { conditions: [{ field: '', op: 'contains', value: '/ping' }], fields: [] },
    })
    const input = wrapper.get('input[aria-label="Campo"]')
    await input.setValue('comment.body')
    await input.trigger('change')

    const emitted = wrapper.emitted('update')?.at(-1)?.[0] as { field: string }[]
    expect(emitted[0]?.field).toBe('comment.body')
  })

  it('con campos, se elige de la lista', () => {
    const wrapper = mount(ConditionRows, {
      props: {
        conditions: [{ field: 'comment.body', op: 'contains', value: '/ping' }],
        fields: [{ path: 'comment.body', label: 'Texto del comentario', type: 'string' }],
      },
    })
    expect(wrapper.find('select[aria-label="Campo"]').exists()).toBe(true)
    expect(wrapper.find('input[aria-label="Campo"]').exists()).toBe(false)
  })
})
