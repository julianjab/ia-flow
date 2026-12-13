import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const api = vi.hoisted(() => ({
  getDevFlow: vi.fn(),
  saveDevFlowRepo: vi.fn(),
  setDevFlowPaused: vi.fn(),
}))
vi.mock('@/features/dev-flow/api', () => api)

import DevFlowList from '../DevFlowList.vue'

const IA_FLOW = { repo: 'julianjab/ia-flow', enabled: false, notes: '' }
const SANDBOX = { repo: 'julianjab/sandbox', enabled: true, notes: 'bun run check' }

async function render() {
  const w = mount(DevFlowList, { props: { installation: '7' } })
  await flushPromises()
  return w
}

beforeEach(() => {
  vi.clearAllMocks()
  api.getDevFlow.mockResolvedValue({ paused: false, repos: [IA_FLOW, SANDBOX] })
})

describe('DevFlowList', () => {
  it('lists each repo with its switch, state and notes', async () => {
    const w = await render()
    const sandbox = w.get('[data-test="dev-repo-julianjab-sandbox"]')
    expect((sandbox.get('[role="switch"]').element as HTMLInputElement).checked).toBe(true)
    expect(sandbox.text()).toContain('bun run check')
    expect(w.get('[data-test="dev-repo-julianjab-ia-flow"]').text()).toContain('Sin notas')
    expect(w.text()).toContain('1 de 2 prendidos')
  })

  it('turning a repo on saves it with its notes and shows it on', async () => {
    api.saveDevFlowRepo.mockResolvedValue({ ...IA_FLOW, enabled: true })
    const w = await render()
    await w.get('[data-test="dev-switch-julianjab-ia-flow"]').setValue(true)
    await flushPromises()
    expect(api.saveDevFlowRepo).toHaveBeenCalledWith('7', 'julianjab/ia-flow', {
      enabled: true,
      notes: '',
    })
    const sw = w.get('[data-test="dev-switch-julianjab-ia-flow"]').element as HTMLInputElement
    expect(sw.checked).toBe(true)
  })

  it('a repo without CI stays off and shows the error in its row', async () => {
    api.saveDevFlowRepo.mockRejectedValue(
      new Error('julianjab/ia-flow no tiene CI: agrega un workflow'),
    )
    const w = await render()
    await w.get('[data-test="dev-switch-julianjab-ia-flow"]').setValue(true)
    await flushPromises()
    const sw = w.get('[data-test="dev-switch-julianjab-ia-flow"]').element as HTMLInputElement
    expect(sw.checked).toBe(false)
    expect(w.get('[data-test="dev-error-julianjab-ia-flow"]').text()).toContain('no tiene CI')
    expect(w.find('[data-test="dev-error-julianjab-sandbox"]').exists()).toBe(false)
  })

  it('editing the notes saves them trimmed, keeping the switch as it is', async () => {
    api.saveDevFlowRepo.mockResolvedValue({ ...SANDBOX, notes: 'make test' })
    const w = await render()
    await w.get('[data-test="dev-edit-notes-julianjab-sandbox"]').trigger('click')
    await w.get('[data-test="dev-notes-julianjab-sandbox"]').setValue('  make test ')
    await w.get('[data-test="dev-save-notes-julianjab-sandbox"]').trigger('click')
    await flushPromises()
    expect(api.saveDevFlowRepo).toHaveBeenCalledWith('7', 'julianjab/sandbox', {
      enabled: true,
      notes: 'make test',
    })
    expect(w.get('[data-test="dev-repo-julianjab-sandbox"]').text()).toContain('make test')
  })

  it('pausing everything shows the notice and the button resumes', async () => {
    api.setDevFlowPaused.mockResolvedValue({ paused: true, repos: [IA_FLOW, SANDBOX] })
    const w = await render()
    expect(w.find('[data-test="dev-paused"]').exists()).toBe(false)
    await w.get('[data-test="dev-pause"]').trigger('click')
    await flushPromises()
    expect(api.setDevFlowPaused).toHaveBeenCalledWith('7', true)
    expect(w.find('[data-test="dev-paused"]').exists()).toBe(true)
    expect(w.get('[data-test="dev-pause"]').text()).toBe('Reanudar')
  })

  it('says so when the App sees no repo', async () => {
    api.getDevFlow.mockResolvedValue({ paused: false, repos: [] })
    const w = await render()
    expect(w.find('[data-test="dev-empty"]').exists()).toBe(true)
  })
})
