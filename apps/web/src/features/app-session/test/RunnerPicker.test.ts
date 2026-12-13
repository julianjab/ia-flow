// T82: elegir el runner desde la portada, y entrar con la App de ese runner.

import { flushPromises, mount } from '@vue/test-utils'
import axios from 'axios'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h } from 'vue'
import RunnerPicker from '@/features/app-session/RunnerPicker.vue'
import { runnerUrl } from '@/features/app-session/runner'
import { useLoginUrl } from '@/features/app-session/useLoginUrl'

describe('RunnerPicker', () => {
  beforeEach(() => {
    localStorage.clear()
    vi.stubEnv('VITE_APP_API', 'https://api.default.dev')
  })
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  })

  it('muestra el de siempre y cambia a otro', async () => {
    const wrapper = mount(RunnerPicker)
    expect(wrapper.get('[data-test="runner-url"]').text()).toBe('https://api.default.dev')
    expect(wrapper.text()).toContain('el de siempre')

    await wrapper.get('[data-test="runner-change"]').trigger('click')
    await wrapper.get('[data-test="runner-input"]').setValue('https://runner.acme.dev/')
    await wrapper.get('form').trigger('submit')

    expect(runnerUrl()).toBe('https://runner.acme.dev')
    expect(wrapper.emitted('changed')).toHaveLength(1)
    expect(wrapper.get('[data-test="runner-url"]').text()).toBe('https://runner.acme.dev')
    expect(wrapper.text()).not.toContain('el de siempre')
  })

  it('una URL inválida no se usa y dice por qué', async () => {
    const wrapper = mount(RunnerPicker)
    await wrapper.get('[data-test="runner-change"]').trigger('click')
    await wrapper.get('[data-test="runner-input"]').setValue('runner.acme.dev')
    await wrapper.get('form').trigger('submit')

    expect(wrapper.get('[role="alert"]').text()).toContain('URL http(s)')
    expect(runnerUrl()).toBe('https://api.default.dev')
    expect(wrapper.emitted('changed')).toBeUndefined()
  })

  it('vuelve al de siempre', async () => {
    localStorage.setItem('ia-flow:app:runner', 'https://runner.acme.dev')
    const wrapper = mount(RunnerPicker)
    await wrapper.get('[data-test="runner-change"]').trigger('click')
    await wrapper.get('[data-test="runner-reset"]').trigger('click')

    expect(runnerUrl()).toBe('https://api.default.dev')
    expect(wrapper.emitted('changed')).toHaveLength(1)
  })
})

describe('useLoginUrl', () => {
  const Probe = defineComponent({
    setup() {
      const login = useLoginUrl()
      return () => h('a', { href: login.value ?? '' })
    },
  })

  beforeEach(() => vi.stubEnv('VITE_APP_CLIENT_ID', 'Iv-build'))
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  })

  it('entra con la App del runner elegido', async () => {
    vi.spyOn(axios, 'get').mockResolvedValue({ data: { client_id: 'Iv-runner' } })
    const wrapper = mount(Probe)
    await flushPromises()
    expect(wrapper.get('a').attributes('href')).toContain('client_id=Iv-runner')
  })

  it('un runner sin /api/app/info: el client id del build', async () => {
    vi.spyOn(axios, 'get').mockRejectedValue(new Error('404'))
    const wrapper = mount(Probe)
    await flushPromises()
    expect(wrapper.get('a').attributes('href')).toContain('client_id=Iv-build')
  })
})
