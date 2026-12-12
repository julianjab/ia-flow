import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'
import { useAssistantStore } from '@/stores/assistant'

// El shell arranca la bandeja: sin red, el inbox vacío y el stream de mentira.
vi.mock('@/features/inbox/api', () => ({
  getInbox: async () => ({
    generated_at: '2026-01-01T10:05:00.000Z',
    projects: [{ id: 'core', board: { owner: 'acme', number: 1 } }],
    items: [],
  }),
  getTasks: async () => null,
  getTaskDetail: vi.fn(),
  getBoardRest: vi.fn(),
  getRepoIssues: vi.fn(),
  getEpic: vi.fn(),
  postTaskAction: vi.fn(),
  explainTask: vi.fn(),
}))
vi.mock('@/features/inbox/stream', () => ({ connectRunnerStream: () => ({ close: vi.fn() }) }))

import AppShell from '../AppShell.vue'

const Blank = { template: '<p>pantalla</p>' }

/**
 * El ancho de la ventana. `useIsMobile` lee `matchMedia` (que jsdom no trae) y
 * comparte UN `MediaQueryList` por query entre tests: el stub se arma una vez y
 * `matches` lee este flag, que `useIsMobile` re-sincroniza al volver a montar.
 */
let narrow = false
function phone() {
  narrow = true
}
beforeAll(() => {
  vi.stubGlobal('matchMedia', (query: string) => ({
    get matches() {
      return narrow && query.includes('max-width')
    },
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }))
})
let mounted: { unmount: () => void } | null = null

async function render() {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      {
        path: '/',
        component: AppShell,
        children: [
          { path: '', name: 'inbox', component: Blank },
          { path: 'en-curso', name: 'running', component: Blank },
          { path: 'proximo', name: 'next', component: Blank },
          { path: 'mejoras', name: 'improvements', component: Blank },
          { path: 'buscar', name: 'github-search', component: Blank },
          { path: 'flujos', name: 'flows', component: Blank },
          { path: 'config', name: 'config', component: Blank },
          { path: 'webhooks', name: 'webhooks', component: Blank },
          { path: 'estado', name: 'health', component: Blank },
          { path: 'estado/logs', name: 'logs', component: Blank },
        ],
      },
      { path: '/servers', component: Blank },
    ],
  })
  await router.push('/')
  await router.isReady()
  const pinia = createPinia()
  setActivePinia(pinia)
  const w = mount(
    { template: '<router-view />' },
    { global: { plugins: [router, pinia] }, attachTo: document.body },
  )
  mounted = w
  await flushPromises()
  return { w, router }
}

afterEach(() => {
  mounted?.unmount()
  mounted = null
  narrow = false
  document.body.innerHTML = ''
})

describe('AppShell', () => {
  it('en desktop, el menú lateral lleva a las tres vistas y, debajo, a lo que se consulta', async () => {
    const { w } = await render()
    expect(w.findAll('.side__label').map((l) => l.text())).toEqual([
      'Para mí',
      'En curso',
      'Próximo',
      'Estado del runner',
      'Mejoras',
      'Buscar en GitHub',
      'Webhooks',
      'Config',
      'Runners',
    ])
    expect(w.find('.side__link.router-link-exact-active .side__label').text()).toBe('Para mí')
    expect(w.find('[data-test="tab-inbox"]').exists()).toBe(false)
  })

  it('los flujos aparecen sólo con VITE_FLOWS=1', async () => {
    vi.stubEnv('VITE_FLOWS', '1')
    try {
      const { w } = await render()
      expect(w.findAll('.side__label').map((l) => l.text())).toContain('Flujos')
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('el runner de la barra dice cómo está y lleva a /servers', async () => {
    const { w, router } = await render()
    expect(w.get('[data-test="runner-status"]').text()).toBe('0 corriendo · 0 en cola')
    await w.get('.bar__runner').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.path).toBe('/servers')
  })

  it('en un teléfono no hay menú lateral: la tab bar lleva a las tres vistas y al asistente', async () => {
    phone()
    const { w } = await render()
    expect(w.find('.side').exists()).toBe(false)
    expect(w.findAll('.tb__label').map((l) => l.text())).toEqual([
      'Para mí',
      'En curso',
      'Próximo',
      'Asistente',
    ])
    expect(w.get('[data-test="tab-inbox"]').classes()).toContain('router-link-exact-active')
  })

  it('sin decisiones la pestaña Para mí no dibuja un contador en cero', async () => {
    phone()
    const { w } = await render()
    expect(w.find('[data-test="tab-inbox"] .tb__badge').exists()).toBe(false)
  })

  it('la pestaña Asistente abre el asistente y marca lo no leído', async () => {
    phone()
    const { w } = await render()
    const ui = useAssistantStore()
    ui.unread = true
    await flushPromises()
    expect(w.find('[data-test="tab-assistant"] .tb__dot').exists()).toBe(true)
    await w.get('[data-test="tab-assistant"]').trigger('click')
    expect(ui.isOpen).toBe(true)
    expect(ui.unread).toBe(false)
  })

  it('las pestañas de ruta navegan', async () => {
    phone()
    const { w, router } = await render()
    await w.get('[data-test="tab-running"]').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('running')
  })

  it('en un teléfono, el avatar abre «Más» con lo que se consulta', async () => {
    phone()
    const { w, router } = await render()
    await w.get('[data-test="more"]').trigger('click')
    await flushPromises()
    const links = [...document.body.querySelectorAll('.more__label')].map((l) => l.textContent)
    expect(links).toEqual([
      'Estado del runner',
      'Mejoras',
      'Buscar en GitHub',
      'Webhooks',
      'Config',
      'Runners',
    ])
    ;(document.body.querySelector('.more__link') as HTMLElement).click()
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('health')
  })
})
