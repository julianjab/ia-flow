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

async function editor(id: string, check?: string) {
  const router = routerAt()
  await router.push(`/flujos/${id}`)
  const props = check ? { id, check } : { id }
  const wrapper = mount(FlowEditor, { props, global: { plugins: [router] } })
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
  it('shows each flow with its source, repos, agents and cards', async () => {
    const wrapper = mount(FlowList, { global: { plugins: [routerAt()] } })
    await flushPromises()
    const card = wrapper.get('[data-test="flow-f1"]')
    expect(card.text()).toContain('Backend')
    expect(card.text()).toContain('Status del issue')
    expect(card.text()).toContain('acme/api')
    expect(card.text()).toContain('3 agentes · 4 tarjetas')
  })
})

describe('FlowEditor', () => {
  it('creates a new flow from the basic template and opens it', async () => {
    saveFlow.mockResolvedValue(flow({ id: 'f9', name: 'Web' }))
    const { wrapper, router } = await editor('nuevo')
    expect(
      wrapper.findAll('button[data-test^="card-"]').map((b) => b.attributes('data-test')),
    ).toEqual(['card-refiner', 'card-implementer', 'card-reviewer', 'card-implementer'])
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

  it('moves the cards when the source changes to a Project and says so', async () => {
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

  it('says how it is checked when it is not against a runner', async () => {
    expect((await editor('f1')).wrapper.find('[data-test="flow-check"]').exists()).toBe(false)
    const { wrapper } = await editor('f1', 'La carga completa se valida en tu runner.')
    expect(wrapper.get('[data-test="flow-check"]').text()).toBe(
      'La carga completa se valida en tu runner.',
    )
  })

  it('keeps Guardar disabled until something changes', async () => {
    const { wrapper } = await editor('f1')
    expect(wrapper.get('[data-test="save-flow"]').attributes('disabled')).toBeDefined()
    await wrapper.get('[data-test="flow-name"]').setValue('API')
    expect(wrapper.get('[data-test="save-flow"]').attributes('disabled')).toBeUndefined()
  })

  it('adds an own agent from a column and asks for its instructions', async () => {
    const { wrapper } = await editor('f1')
    await wrapper.get('[data-test="add-card-todo"]').setValue('custom')
    expect(wrapper.find('[data-test="card-custom-1"]').exists()).toBe(true)
    expect(wrapper.get('.cd__panel').text()).toContain('Agente propio 1')
    expect(wrapper.text()).toContain('Sin instrucciones no se puede guardar')
    await wrapper.get('[data-test="remove-card"]').trigger('click')
    expect(wrapper.find('[data-test="card-custom-1"]').exists()).toBe(false)
    expect(wrapper.find('.cd__panel').exists()).toBe(false)
  })

  it('opens a card with its five sections and Avanzado closed', async () => {
    const { wrapper } = await editor('f1')
    expect(wrapper.find('.cd__panel').exists()).toBe(false)
    await wrapper.get('[data-test="card-refiner"]').trigger('click')
    const panel = wrapper.get('.cd__panel')
    expect(panel.findAll('h4').map((h) => h.text())).toEqual([
      'Cuándo corre',
      'Brief',
      'Salidas',
      'Qué usa',
      'Dónde corre',
    ])
    expect(panel.get('[data-test="card-advanced"]').attributes('open')).toBeUndefined()
    expect(panel.find('[aria-label="Si se cumple o no"]').exists()).toBe(true)
    await wrapper.get('[data-test="close-card"]').trigger('click')
    expect(wrapper.find('.cd__panel').exists()).toBe(false)
  })

  it('saves from the open card, which closes so the answer of the runner shows', async () => {
    saveFlow.mockRejectedValue(new Error('no carga'))
    const { wrapper } = await editor('f1')
    await wrapper.get('[data-test="card-reviewer"]').trigger('click')
    await wrapper.get('[data-test="trigger-ci"]').setValue(true)
    await wrapper.get('[data-test="save-flow-card"]').trigger('click')
    await flushPromises()
    expect(saveFlow).toHaveBeenCalledOnce()
    expect(wrapper.find('.cd__panel').exists()).toBe(false)
    expect(wrapper.get('[role="alert"]').text()).toContain('no carga')
  })

  it('warns when one event runs the same agent twice', async () => {
    const { wrapper } = await editor('f1')
    expect(wrapper.find('[data-test="flow-overlaps"]').exists()).toBe(false)
    await wrapper.get('[data-test="card-reviewer"]').trigger('click')
    await wrapper.get('[data-test="trigger-comment"]').setValue(true)
    await wrapper.get('[data-test="add-card-anywhere"]').setValue('reviewer')
    await wrapper.get('[data-test="trigger-comment"]').setValue(true)
    expect(wrapper.get('[data-test="flow-overlaps"]').text()).toContain('corre dos veces')
  })

  it('saves «CI en rojo» as a run of its own, with its condition', async () => {
    saveFlow.mockImplementation(async (_id: string, input: FlowInput) => ({ ...flow(), ...input }))
    const { wrapper } = await editor('f1')
    await wrapper.get('[data-test="card-reviewer"]').trigger('click')
    await wrapper.get('[data-test="trigger-ci"]').setValue(true)
    await wrapper.get('[data-test="save-flow"]').trigger('click')
    await flushPromises()
    const [, input] = saveFlow.mock.calls[0] as [string, FlowInput]
    const runs = input.board.cards.find((card) => card.agent === 'reviewer')?.runs ?? []
    expect(runs.map((run) => run.triggers)).toEqual([['arrive'], ['ci']])
    expect(runs[1]?.conditions.step).toEqual([{ field: 'conclusion', op: 'eq', value: 'failure' }])
  })

  it('reorders the cards of a column with Alt+arrow on the handle', async () => {
    const { wrapper } = await editor('f1')
    await wrapper.get('[data-test="add-card-todo"]').setValue('custom')
    await wrapper.get('[data-test="close-card"]').trigger('click')
    const order = () =>
      wrapper
        .get('[data-lane="todo"]')
        .findAll('button[data-test^="card-"]')
        .map((b) => b.attributes('data-test'))
    expect(order()).toEqual(['card-refiner', 'card-custom-1'])
    const handle = wrapper.get('[data-lane="todo"] .bc__handle')
    await handle.trigger('keydown', { key: 'ArrowDown' })
    expect(order()).toEqual(['card-refiner', 'card-custom-1'])
    await handle.trigger('keydown', { key: 'ArrowDown', altKey: true })
    expect(order()).toEqual(['card-custom-1', 'card-refiner'])
  })

  it('shows what was written by hand, with its reason, and nothing to edit', async () => {
    const { wrapper } = await editor('f1')
    const piece = wrapper.get('[data-test="manual-piece"]')
    expect(piece.text()).toContain('release')
    expect(piece.text()).toContain('Corre una acción propia (deploy).')
    expect(piece.find('button, input, select').exists()).toBe(false)
  })
})
