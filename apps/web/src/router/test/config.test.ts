// Las rutas de la web de config: sin `VITE_FLOWS=1`, una organización abre en sus eventos y los
// flujos no existen; con la bandera, abre en los flujos (D4 del lienzo, T32).

import { afterEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'

const Blank = { default: { template: '<div/>' } }
vi.mock('@/views/config/ConfigHomeView.vue', () => Blank)
vi.mock('@/views/config/ConfigCallbackView.vue', () => Blank)
vi.mock('@/views/config/ConfigCanvasListView.vue', () => Blank)
vi.mock('@/views/config/ConfigCanvasView.vue', () => Blank)
vi.mock('@/views/config/ConfigFlowsView.vue', () => Blank)
vi.mock('@/views/config/ConfigFlowView.vue', () => Blank)

async function go(to: string) {
  const { configRoutes } = await import('../config')
  const router = createRouter({ history: createMemoryHistory(), routes: configRoutes() })
  await router.push(to)
  await router.isReady()
  return { path: router.currentRoute.value.path, name: router.currentRoute.value.name }
}

describe('rutas de la web de config', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('sin la bandera, la organización abre en los eventos', async () => {
    expect(await go('/o/42')).toEqual({ path: '/o/42/eventos', name: 'canvas' })
  })

  it('sin la bandera, los flujos no existen', async () => {
    expect(await go('/o/42/flujos')).toEqual({ path: '/', name: 'home' })
  })

  it('el editor de una pipeline del lienzo', async () => {
    expect(await go('/o/42/eventos/nueva')).toEqual({
      path: '/o/42/eventos/nueva',
      name: 'canvas-pipeline',
    })
  })

  it('el editor de una condición guardada', async () => {
    expect(await go('/o/42/condiciones/nueva')).toEqual({
      path: '/o/42/condiciones/nueva',
      name: 'canvas-condition',
    })
    expect(await go('/o/42/condiciones/pais-en')).toEqual({
      path: '/o/42/condiciones/pais-en',
      name: 'canvas-condition',
    })
  })

  it('con VITE_FLOWS=1, la organización abre en los flujos', async () => {
    vi.stubEnv('VITE_FLOWS', '1')
    expect(await go('/o/42')).toEqual({ path: '/o/42/flujos', name: 'flows' })
  })
})
