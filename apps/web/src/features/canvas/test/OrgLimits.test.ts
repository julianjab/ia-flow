import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const api = vi.hoisted(() => ({ getSettings: vi.fn(), saveSettings: vi.fn() }))
vi.mock('@/features/canvas/api', () => api)

import OrgLimits from '../OrgLimits.vue'

async function mounted() {
  const w = mount(OrgLimits, { props: { installation: '1' } })
  await flushPromises()
  await w.get('[data-test="org-limits-open"]').trigger('click')
  return w
}

async function type(w: Awaited<ReturnType<typeof mounted>>, test: string, value: string) {
  const input = w.get(`[data-test="${test}"]`)
  ;(input.element as HTMLInputElement).value = value
  await input.trigger('change')
}

describe('OrgLimits', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    api.getSettings.mockResolvedValue({ limits: undefined })
    api.saveSettings.mockImplementation(async (_installation, settings) => settings)
  })

  it('guarda al salir del campo, sin botón aparte', async () => {
    const w = await mounted()
    expect(w.find('[data-test="org-limits-save"]').exists()).toBe(false)

    await type(w, 'org-max-depth', '0')
    expect(api.saveSettings).toHaveBeenCalledWith('1', { limits: { max_depth: 0 } })
    await flushPromises()
    expect(w.get('[data-test="org-limits-state"]').text()).toBe('Guardado')
  })

  it('un cambio que llega mientras guarda se guarda después, el último', async () => {
    let release!: () => void
    api.saveSettings.mockImplementationOnce(
      (_installation, settings) =>
        new Promise((resolve) => {
          release = () => resolve(settings)
        }),
    )
    const w = await mounted()
    await type(w, 'org-max-depth', '1')
    expect(w.get('[data-test="org-limits-state"]').text()).toBe('Guardando…')
    await type(w, 'org-max-cost', '5')
    expect(api.saveSettings).toHaveBeenCalledTimes(1)

    release()
    await flushPromises()
    expect(api.saveSettings).toHaveBeenCalledTimes(2)
    expect(api.saveSettings).toHaveBeenLastCalledWith('1', {
      limits: { max_depth: 1, max_cost_per_origin: 5 },
    })
  })

  it('si falla, lo dice y deja reintentar', async () => {
    api.saveSettings.mockRejectedValueOnce(new Error('sin red'))
    const w = await mounted()
    await type(w, 'org-max-depth', '2')
    await flushPromises()
    expect(w.get('[role="alert"]').text()).toContain('sin red')

    await w.get('[data-test="org-limits-retry"]').trigger('click')
    await flushPromises()
    expect(api.saveSettings).toHaveBeenLastCalledWith('1', { limits: { max_depth: 2 } })
    expect(w.find('[role="alert"]').exists()).toBe(false)
  })
})
