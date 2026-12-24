// El router mínimo: `/` bandeja, `/webhooks`, `/servers`; sin server elegido, todo va a /servers.

import { beforeEach, describe, expect, it, vi } from 'vitest'

const hasChosenServer = vi.fn<() => boolean>()

vi.mock('@/features/servers/selection', () => ({
  hasChosenServer: () => hasChosenServer(),
}))

// Los componentes de las rutas no importan acá: el guard decide por path.
vi.mock('@/views/AppShell.vue', () => ({ default: { template: '<div><router-view/></div>' } }))
vi.mock('@/views/InboxView.vue', () => ({ default: { template: '<div/>' } }))
vi.mock('@/views/WebhooksView.vue', () => ({ default: { template: '<div/>' } }))
vi.mock('@/views/ServerPickerView.vue', () => ({ default: { template: '<div/>' } }))
vi.mock('@/views/AppOrgsView.vue', () => ({ default: { template: '<div/>' } }))
vi.mock('@/views/AppScopesView.vue', () => ({ default: { template: '<div/>' } }))
vi.mock('@/views/AppLoginView.vue', () => ({ default: { template: '<div/>' } }))

async function go(to: string): Promise<{ path: string; name: unknown }> {
  vi.resetModules()
  const { default: router } = await import('../index')
  await router.push(to).catch(() => {})
  await router.isReady()
  return { path: router.currentRoute.value.path, name: router.currentRoute.value.name }
}

describe('rutas y guard de server elegido', () => {
  beforeEach(() => {
    hasChosenServer.mockReset()
  })

  it('con un server elegido la raíz es la bandeja', async () => {
    hasChosenServer.mockReturnValue(true)
    expect(await go('/')).toEqual({ path: '/', name: 'inbox' })
  })

  it('/webhooks se monta', async () => {
    hasChosenServer.mockReturnValue(true)
    expect(await go('/webhooks')).toEqual({ path: '/webhooks', name: 'webhooks' })
  })

  it('sin server elegido, la bandeja y los webhooks mandan a /servers', async () => {
    hasChosenServer.mockReturnValue(false)
    expect((await go('/')).path).toBe('/servers')
    expect((await go('/webhooks')).path).toBe('/servers')
  })

  it('/servers queda afuera del corte — es de donde se sale', async () => {
    hasChosenServer.mockReturnValue(false)
    expect(await go('/servers')).toEqual({ path: '/servers', name: 'servers' })
  })

  it('la App de configuración no pide runner elegido: usa el de esta web y el login de la persona', async () => {
    hasChosenServer.mockReturnValue(false)
    expect(await go('/configurar')).toEqual({ path: '/configurar', name: 'app-orgs' })
    expect(await go('/configurar/entrar?code=c&state=s')).toMatchObject({
      path: '/configurar/entrar',
      name: 'app-login',
    })
    expect(await go('/configurar/7')).toMatchObject({ path: '/configurar/7', name: 'app-scopes' })
    // Lo que no es la App sigue pidiendo un runner.
    expect((await go('/configurarx')).path).toBe('/servers')
  })

  it('una ruta de la web vieja (dashboard, projects…) cae en la bandeja', async () => {
    hasChosenServer.mockReturnValue(true)
    expect((await go('/dashboard')).path).toBe('/')
    expect((await go('/projects/abc/overview')).path).toBe('/')
  })
})
