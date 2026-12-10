import type { FlowInput } from '@ia-flow/shared'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'
import { catalog, flow } from './fixtures'

const getFlows = vi.fn()
const saveFlow = vi.fn()
const deleteFlow = vi.fn()
vi.mock('@/features/flows/api', () => ({
  getFlows: () => getFlows(),
  saveFlow: (id: string | null, input: FlowInput) => saveFlow(id, input),
  deleteFlow: (id: string) => deleteFlow(id),
}))

import FlowEditor from '../FlowEditor.vue'
import FlowList from '../FlowList.vue'

function routerAt() {
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/flujos', name: 'flows', component: { template: '<div />' } },
      { path: '/flujos/:id', name: 'flow', component: { template: '<div />' } },
    ],
  })
}

async function editor(id: string) {
  const router = routerAt()
  await router.push(`/flujos/${id}`)
  const wrapper = mount(FlowEditor, { props: { id }, global: { plugins: [router] } })
  await flushPromises()
  return { wrapper, router }
}

beforeEach(() => {
  setActivePinia(createPinia())
  getFlows.mockReset().mockResolvedValue({ flows: [flow()], catalog })
  saveFlow.mockReset()
  deleteFlow.mockReset()
})

describe('FlowList', () => {
  it('shows each flow with its source, repos and active agents', async () => {
    const wrapper = mount(FlowList, { global: { plugins: [routerAt()] } })
    await flushPromises()
    const card = wrapper.get('[data-test="flow-f1"]')
    expect(card.text()).toContain('Backend')
    expect(card.text()).toContain('Status del issue')
    expect(card.text()).toContain('acme/api')
    expect(card.text()).toContain('1 agentes activos')
  })
})

describe('FlowEditor', () => {
  it('creates a new flow from the basic template and opens it', async () => {
    saveFlow.mockResolvedValue(flow({ id: 'f9', name: 'Web' }))
    const { wrapper, router } = await editor('nuevo')
    expect(
      wrapper.findAll('button[data-test^="agent-"]').map((b) => b.attributes('data-test')),
    ).toEqual(['agent-refiner', 'agent-implementer', 'agent-reviewer'])
    await wrapper.get('[data-test="flow-name"]').setValue('Web')
    await wrapper.get('[data-test="add-repo"]').setValue('acme/web')
    await wrapper.get('[data-test="save-flow"]').trigger('click')
    await flushPromises()
    const [id, input] = saveFlow.mock.calls[0] as [string | null, FlowInput]
    expect(id).toBeNull()
    expect(input).toMatchObject({ name: 'Web', repos: ['acme/web'], template: 'basic' })
    expect(router.currentRoute.value.params.id).toBe('f9')
  })

  it('does not offer a repo that another flow already has', async () => {
    getFlows.mockResolvedValue({
      flows: [flow(), flow({ id: 'f2', repos: ['acme/web'] })],
      catalog,
    })
    const { wrapper } = await editor('f1')
    const options = wrapper
      .get('[data-test="add-repo"]')
      .findAll('option')
      .map((o) => o.text())
    expect(options).toEqual(['+ Sumar un repo', 'acme/app'])
  })

  it('moves the agents when the source changes to a Project and says so', async () => {
    const { wrapper } = await editor('f1')
    await wrapper.get('[data-test="source-project"]').trigger('click')
    expect(wrapper.text()).toContain('Cambiaste la fuente')
    expect(wrapper.text()).toContain('Build')
    expect(wrapper.text()).not.toContain('In progress')
  })

  it('shows what the runner rejected next to the save button', async () => {
    saveFlow.mockRejectedValue(new Error('acme/api ya está en el flujo «Web»'))
    const { wrapper } = await editor('f1')
    await wrapper.get('[data-test="flow-name"]').setValue('API')
    await wrapper.get('[data-test="save-flow"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).toContain('acme/api ya está en el flujo «Web»')
  })

  it('keeps Guardar disabled until something changes', async () => {
    const { wrapper } = await editor('f1')
    expect(wrapper.get('[data-test="save-flow"]').attributes('disabled')).toBeDefined()
    await wrapper.get('[data-test="flow-name"]').setValue('API')
    expect(wrapper.get('[data-test="save-flow"]').attributes('disabled')).toBeUndefined()
  })

  it('adds an own agent from a column and asks for its instructions', async () => {
    const { wrapper } = await editor('f1')
    await wrapper.get('[data-test="add-agent-todo"]').setValue('custom')
    expect(wrapper.find('[data-test="agent-custom-1"]').exists()).toBe(true)
    expect((wrapper.get('[data-test="agent-name"]').element as HTMLInputElement).value).toBe(
      'Agente propio 1',
    )
    expect(wrapper.text()).toContain('Sin instrucciones no se puede guardar')
    await wrapper.get('[data-test="remove-agent"]').trigger('click')
    expect(wrapper.find('[data-test="agent-custom-1"]').exists()).toBe(false)
  })
})
