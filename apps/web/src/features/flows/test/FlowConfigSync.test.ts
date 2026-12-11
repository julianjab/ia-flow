import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'
import { newFlow } from '../draft'
import { overlaps } from '../overlaps'
import { catalog, flow } from './fixtures'

const getFlows = vi.fn()
const importFlow = vi.fn()
const exportFlow = vi.fn()
vi.mock('@/features/flows/api', () => ({
  getFlows: () => getFlows(),
  saveFlow: vi.fn(),
  deleteFlow: vi.fn(),
  importFlow: (project: string) => importFlow(project),
  exportFlow: (id: string) => exportFlow(id),
}))

import FlowEditor from '../FlowEditor.vue'
import FlowList from '../FlowList.vue'

const withConfig = { ...catalog, config_projects: ['acme', 'web'] }

function routerAt() {
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/flujos', name: 'flows', component: { template: '<div />' } },
      { path: '/flujos/:id', name: 'flow', component: { template: '<div />' } },
    ],
  })
}

beforeEach(() => {
  setActivePinia(createPinia())
  getFlows.mockReset().mockResolvedValue({ flows: [flow()], catalog: withConfig })
  importFlow.mockReset()
  exportFlow.mockReset()
  URL.createObjectURL = vi.fn(() => 'blob:file')
  URL.revokeObjectURL = vi.fn()
})

describe('importar de la config', () => {
  it('imports the chosen project and opens the new flow', async () => {
    importFlow.mockResolvedValue(flow({ id: 'f7', name: 'web' }))
    const router = routerAt()
    const wrapper = mount(FlowList, { global: { plugins: [router] } })
    await flushPromises()
    await wrapper.get('[data-test="import-project"]').setValue('web')
    await wrapper.get('[data-test="import-flow"]').trigger('click')
    await flushPromises()
    expect(importFlow).toHaveBeenCalledWith('web')
    expect(router.currentRoute.value.params.id).toBe('f7')
  })

  it('says why the runner could not read it', async () => {
    importFlow.mockRejectedValue(new Error('La config del proyecto acme no se lee'))
    const wrapper = mount(FlowList, { global: { plugins: [routerAt()] } })
    await flushPromises()
    await wrapper.get('[data-test="import-flow"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).toContain('no se lee')
  })

  it('is not offered without a config (the App)', async () => {
    getFlows.mockResolvedValue({ flows: [flow()], catalog })
    const wrapper = mount(FlowList, { global: { plugins: [routerAt()] } })
    await flushPromises()
    expect(wrapper.find('[data-test="import-flow"]').exists()).toBe(false)
  })
})

describe('exportar', () => {
  async function editor() {
    const router = routerAt()
    await router.push('/flujos/f1')
    const wrapper = mount(FlowEditor, { props: { id: 'f1' }, global: { plugins: [router] } })
    await flushPromises()
    return wrapper
  }

  it('lists the files the saved flow writes, each one to copy or download', async () => {
    exportFlow.mockResolvedValue({
      project: 'acme',
      files: [{ path: 'pipelines/in-progress-arrive.yaml', content: 'id: in-progress-arrive\n' }],
    })
    const wrapper = await editor()
    await wrapper.get('[data-test="export-flow"]').trigger('click')
    await flushPromises()
    expect(exportFlow).toHaveBeenCalledWith('f1')
    const files = wrapper.get('[data-test="export-files"]')
    expect(files.text()).toContain('pipelines/in-progress-arrive.yaml')
    expect(files.text()).toContain('id: in-progress-arrive')
    expect(files.get('a[download]').attributes('download')).toBe('in-progress-arrive.yaml')
    expect(wrapper.text()).toContain('en el proyecto acme')
  })

  it('is not offered without a config', async () => {
    getFlows.mockResolvedValue({ flows: [flow()], catalog })
    const wrapper = await editor()
    expect(wrapper.find('[data-test="export-flow"]').exists()).toBe(false)
  })
})

describe('plantilla recién sembrada', () => {
  it('starts without overlap warnings', () => {
    for (const template of catalog.templates) {
      const seeded = newFlow({ ...catalog, templates: [template] })
      expect(overlaps(seeded.board)).toEqual([])
    }
  })
})
