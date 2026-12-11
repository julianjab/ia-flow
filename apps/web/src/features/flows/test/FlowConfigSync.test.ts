import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'
import { newFlow } from '../draft'
import { overlaps } from '../overlaps'
import { useFlowsStore } from '../store'
import { catalog, flow } from './fixtures'

const getFlows = vi.fn()
const importFlow = vi.fn()
const exportFlow = vi.fn()
const previewPublish = vi.fn()
const publishFlow = vi.fn()
vi.mock('@/features/flows/api', () => ({
  previewPublish: (...args: unknown[]) => previewPublish(...args),
  publishFlow: (...args: unknown[]) => publishFlow(...args),
  getFlows: () => getFlows(),
  saveFlow: vi.fn(),
  deleteFlow: vi.fn(),
  importFlow: (project: string) => importFlow(project),
  exportFlow: (id: string) => exportFlow(id),
}))

import FlowEditor from '../FlowEditor.vue'
import FlowList from '../FlowList.vue'

const target = { repo: 'acme/config', path: 'deploy', base: 'main' }
const withConfig = { ...catalog, config_projects: ['acme', 'web'], publish_target: target }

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
  previewPublish.mockReset()
  publishFlow.mockReset()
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

describe('proponer como PR', () => {
  async function editor() {
    const router = routerAt()
    await router.push('/flujos/f1')
    const wrapper = mount(FlowEditor, { props: { id: 'f1' }, global: { plugins: [router] } })
    await flushPromises()
    return wrapper
  }
  const preview = {
    target,
    project: 'acme',
    base_sha: 'abc1234def',
    changes: [
      {
        path: 'deploy/projects/acme/agents/implementer.yaml',
        status: 'modified',
        before: 'id: implementer\nprompt: antes\n',
        after: 'id: implementer\nprompt: después\n',
      },
    ],
  }

  it('shows the diff against the base and opens the PR only after confirming', async () => {
    previewPublish.mockResolvedValue(preview)
    publishFlow.mockResolvedValue({
      url: 'https://github.com/acme/config/pull/3',
      number: 3,
      branch: 'ia-flow/backend-1',
      flow: flow({ publish_target: target }),
    })
    const wrapper = await editor()
    expect((wrapper.get('[data-test="publish-repo"]').element as HTMLInputElement).value).toBe(
      'acme/config',
    )
    await wrapper.get('[data-test="publish-preview"]').trigger('click')
    await flushPromises()
    expect(previewPublish).toHaveBeenCalledWith('f1', target)
    expect(publishFlow).not.toHaveBeenCalled()
    const diff = wrapper.get('[data-test="publish-diff"]')
    expect(diff.text()).toContain('deploy/projects/acme/agents/implementer.yaml')
    expect(diff.find('.fd__line--del').text()).toContain('prompt: antes')
    expect(diff.find('.fd__line--add').text()).toContain('prompt: después')

    await wrapper.get('[data-test="publish-confirm"]').trigger('click')
    await flushPromises()
    expect(publishFlow).toHaveBeenCalledWith('f1', target, 'abc1234def')
    expect(wrapper.get('[data-test="publish-result"]').text()).toContain('acme/config#3')
    expect(wrapper.find('[data-test="publish-diff"]').exists()).toBe(false)
    // El flujo vuelve con el destino guardado y no queda nada sin guardar.
    expect(useFlowsStore().flows[0]?.publish_target).toEqual(target)
    expect(wrapper.text()).toContain('Todo guardado')
  })

  it('proposes where the flow went last time, not where the runner reads', async () => {
    const own = { repo: 'acme/otra-config', path: '', base: 'release' }
    getFlows.mockResolvedValue({ flows: [flow({ publish_target: own })], catalog: withConfig })
    previewPublish.mockResolvedValue({ ...preview, target: own })
    const wrapper = await editor()
    expect((wrapper.get('[data-test="publish-repo"]').element as HTMLInputElement).value).toBe(
      'acme/otra-config',
    )
    expect((wrapper.get('[data-test="publish-base"]').element as HTMLInputElement).value).toBe(
      'release',
    )
    await wrapper.get('[data-test="publish-preview"]').trigger('click')
    expect(previewPublish).toHaveBeenCalledWith('f1', own)
  })

  it('says when there is nothing to propose', async () => {
    previewPublish.mockResolvedValue({ ...preview, changes: [] })
    const wrapper = await editor()
    await wrapper.get('[data-test="publish-preview"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-test="publish-nothing"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="publish-confirm"]').exists()).toBe(false)
  })

  it('a diff seen for another target is no longer valid', async () => {
    previewPublish.mockResolvedValue(preview)
    const wrapper = await editor()
    await wrapper.get('[data-test="publish-preview"]').trigger('click')
    await flushPromises()
    await wrapper.get('[data-test="publish-base"]').setValue('develop')
    expect(wrapper.find('[data-test="publish-confirm"]').exists()).toBe(false)
  })

  it('does not compare unsaved changes', async () => {
    const wrapper = await editor()
    await wrapper.get('[data-test="flow-name"]').setValue('Otro nombre')
    expect(wrapper.get('[data-test="publish-preview"]').attributes('disabled')).toBeDefined()
  })
})
