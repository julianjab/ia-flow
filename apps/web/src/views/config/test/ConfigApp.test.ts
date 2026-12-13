// Una página de una organización sin sesión muestra sólo el botón para entrar (T50): no la página
// con un 401 al pie. Al volver de GitHub se sigue en la misma página.

import { flushPromises, mount } from '@vue/test-utils'
import axios from 'axios'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'
import { loginUrl, takeReturnTo } from '@/features/app-session/session'
import ConfigApp from '@/views/config/ConfigApp.vue'

const Page = { template: '<p data-test="page">la página</p>' }

async function render(path: string) {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', name: 'home', component: Page },
      { path: '/o/:installation/eventos', name: 'canvas', component: Page },
      { path: '/o/:installation/fuentes', name: 'sources', component: Page },
    ],
  })
  await router.push(path)
  await router.isReady()
  const wrapper = mount(ConfigApp, { global: { plugins: [router] } })
  await flushPromises()
  return wrapper
}

describe('ConfigApp sin sesión', () => {
  beforeEach(() => {
    localStorage.clear()
    sessionStorage.clear()
    vi.stubEnv('VITE_APP_CLIENT_ID', 'Iv1.test')
    // El runner no publica su App (`/api/app/info`): queda el client id del build.
    vi.spyOn(axios, 'get').mockRejectedValue(new Error('404'))
    setActivePinia(createPinia())
  })
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  })

  it('en una organización: el botón para entrar, arriba, y nada de la página', async () => {
    const wrapper = await render('/o/42/fuentes')
    expect(wrapper.find('[data-test="page"]').exists()).toBe(false)
    expect(wrapper.find('h1').text()).toBe('Entra con GitHub')
    const login = wrapper.get('a[data-test="login"]')
    expect(login.attributes('href')).toContain('https://github.com/login/oauth/authorize')
    expect(sessionStorage.getItem('ia-flow:app:return-to')).toBe('/o/42/fuentes')
  })

  it('con sesión, la página', async () => {
    localStorage.setItem('ia-flow:app:session', JSON.stringify({ token: 't', login: 'ana' }))
    setActivePinia(createPinia())
    const wrapper = await render('/o/42/fuentes')
    expect(wrapper.find('[data-test="page"]').exists()).toBe(true)
    expect(wrapper.find('a[data-test="login"]').exists()).toBe(false)
  })

  it('la portada no pasa por el gate (tiene su propia entrada)', async () => {
    const wrapper = await render('/')
    expect(wrapper.find('[data-test="page"]').exists()).toBe(true)
  })
})

describe('volver tras entrar', () => {
  beforeEach(() => sessionStorage.clear())

  it('se vuelve una sola vez a la ruta que pidió entrar', () => {
    loginUrl('Iv1.test', '/o/42/fuentes')
    expect(takeReturnTo()).toBe('/o/42/fuentes')
    expect(takeReturnTo()).toBeNull()
  })

  it('sólo a una ruta de esta página', () => {
    loginUrl('Iv1.test', '//evil.example/x')
    expect(takeReturnTo()).toBeNull()
    loginUrl('Iv1.test', 'https://evil.example')
    expect(takeReturnTo()).toBeNull()
  })

  it('un login sin ruta borra la de uno anterior', () => {
    loginUrl('Iv1.test', '/o/1/eventos')
    loginUrl('Iv1.test')
    expect(takeReturnTo()).toBeNull()
  })
})
