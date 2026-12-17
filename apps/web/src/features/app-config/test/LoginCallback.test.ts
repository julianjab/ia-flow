import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'

vi.mock('@/composables/useServerTarget', () => ({
  serverTarget: () => ({ base: 'https://runner.example' }),
}))
vi.mock('../api', () => ({
  getAppInfo: vi.fn(),
  exchangeCode: vi.fn(async () => ({ access_token: 'ghu_1', token_type: 'bearer' })),
  getInstallations: vi.fn(),
  getRepos: vi.fn(),
  getScopes: vi.fn(),
  setFlow: vi.fn(),
}))

import * as api from '../api'
import LoginCallback from '../LoginCallback.vue'
import { savePending } from '../session'

const Blank = { template: '<p>pantalla</p>' }

async function render(url: string) {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/configurar', name: 'app-orgs', component: Blank },
      { path: '/configurar/entrar', name: 'app-login', component: LoginCallback },
      { path: '/configurar/:inst', name: 'app-scopes', component: Blank },
    ],
  })
  await router.push(url)
  const w = mount({ template: '<RouterView />' }, { global: { plugins: [router] } })
  await flushPromises()
  return { w, router }
}

beforeEach(() => setActivePinia(createPinia()))
afterEach(() => {
  vi.clearAllMocks()
  sessionStorage.clear()
  localStorage.clear()
})

describe('LoginCallback', () => {
  it('con el state de esta pestaña, entra y vuelve a donde se pidió', async () => {
    savePending({ state: 's1', back: '/configurar/7' })
    const { router } = await render('/configurar/entrar?code=c1&state=s1')
    expect(vi.mocked(api.exchangeCode)).toHaveBeenCalledWith('c1')
    expect(router.currentRoute.value.fullPath).toBe('/configurar/7')
    expect(localStorage.getItem('ia-flow:app-token:https://runner.example')).toBe('ghu_1')
  })

  it('con otro state no canjea y ofrece volver a entrar', async () => {
    savePending({ state: 's1', back: '/configurar' })
    const { w } = await render('/configurar/entrar?code=c1&state=otro')
    expect(vi.mocked(api.exchangeCode)).not.toHaveBeenCalled()
    expect(w.find('[data-test="callback-error"]').text()).toContain('no la pidió esta pestaña')
    expect(w.text()).toContain('Volver a entrar')
  })

  it('si GitHub rechaza el code, lo dice', async () => {
    savePending({ state: 's1', back: '/configurar' })
    vi.mocked(api.exchangeCode).mockRejectedValueOnce(new Error('code vencido'))
    const { w } = await render('/configurar/entrar?code=c1&state=s1')
    expect(w.find('[data-test="callback-error"]').text()).toContain(
      'No se pudo entrar: code vencido.',
    )
  })
})
