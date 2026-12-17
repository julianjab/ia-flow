import { AxiosError, AxiosHeaders } from 'axios'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/composables/useServerTarget', () => ({
  serverTarget: () => ({ base: 'https://runner.example' }),
}))
vi.mock('../api', () => ({
  getAppInfo: vi.fn(),
  exchangeCode: vi.fn(),
  getInstallations: vi.fn(),
  getRepos: vi.fn(),
  getScopes: vi.fn(),
  setFlow: vi.fn(),
}))

import * as api from '../api'
import { readToken } from '../session'
import { useAppConfigStore } from '../store'

const mocked = vi.mocked(api)

function failure(status: number, error?: string): AxiosError {
  const headers = new AxiosHeaders()
  return new AxiosError('falló', String(status), { headers }, undefined, {
    status,
    statusText: '',
    headers,
    config: { headers },
    data: error ? { error } : {},
  })
}

const installation = {
  id: 7,
  account: { login: 'acme', type: 'Organization' as const },
  can_admin: true,
  runner: { url: null, own: false },
}

beforeEach(() => {
  setActivePinia(createPinia())
  mocked.getAppInfo.mockResolvedValue({
    client_id: 'Iv1.abc',
    slug: 'ia-flow-dev',
    login_available: true,
  })
})
afterEach(() => {
  vi.clearAllMocks()
  sessionStorage.clear()
  localStorage.clear()
})

describe('useAppConfigStore', () => {
  it('entrar arma la URL de GitHub y el callback canjea el code con ese state', async () => {
    const store = useAppConfigStore()
    const url = new URL((await store.loginUrl('/configurar/7')) as string)
    expect(url.searchParams.get('client_id')).toBe('Iv1.abc')
    expect(url.searchParams.get('redirect_uri')).toBe(`${window.location.origin}/configurar/entrar`)
    const state = url.searchParams.get('state') as string

    mocked.exchangeCode.mockResolvedValue({ access_token: 'ghu_1', token_type: 'bearer' })
    const result = await store.finishLogin({ code: 'c1', state })
    expect(result).toEqual({ ok: true, code: 'c1', back: '/configurar/7' })
    expect(mocked.exchangeCode).toHaveBeenCalledWith('c1')
    expect(store.token).toBe('ghu_1')
    expect(readToken('https://runner.example')).toBe('ghu_1')
  })

  it('no canjea un code que vuelve con otro state, ni dos veces el mismo', async () => {
    const store = useAppConfigStore()
    const state = new URL((await store.loginUrl('/configurar')) as string).searchParams.get('state')
    expect(await store.finishLogin({ code: 'c1', state: 'ajeno' })).toEqual({
      ok: false,
      reason: 'state',
    })
    expect(await store.finishLogin({ code: 'c1', state: state as string })).toEqual({
      ok: false,
      reason: 'state',
    })
    expect(mocked.exchangeCode).not.toHaveBeenCalled()
  })

  it('sin login en el runner no hay URL', async () => {
    mocked.getAppInfo.mockResolvedValue({ client_id: null, login_available: false })
    expect(await useAppConfigStore().loginUrl('/configurar')).toBeNull()
  })

  it('abre una instalación con sus ámbitos y sus repos, con el token de la persona', async () => {
    localStorage.setItem('ia-flow:app-token:https://runner.example', 'ghu_1')
    mocked.getInstallations.mockResolvedValue({ installations: [installation] })
    mocked.getScopes.mockResolvedValue({ installation_id: 7, paused: false, scopes: [] })
    mocked.getRepos.mockResolvedValue({ repos: [{ id: 1, full_name: 'acme/api', flow: false }] })
    const store = useAppConfigStore()
    await store.openInstallation(7)
    expect(mocked.getScopes).toHaveBeenCalledWith('ghu_1', 7)
    expect(store.installation?.account.login).toBe('acme')
    expect(store.canAdmin).toBe(true)
    expect(store.scopes).toEqual([])
    expect(store.repos).toHaveLength(1)
  })

  it('un 401 es la sesión vencida: se cierra en vez de mostrar un error', async () => {
    localStorage.setItem('ia-flow:app-token:https://runner.example', 'ghu_viejo')
    mocked.getInstallations.mockRejectedValue(failure(401))
    const store = useAppConfigStore()
    await store.loadInstallations()
    expect(store.token).toBeNull()
    expect(store.error).toBeNull()
    expect(readToken('https://runner.example')).toBeNull()
  })

  it('prender un flujo relee la instalación; un 422 queda como error con el motivo del runner', async () => {
    localStorage.setItem('ia-flow:app-token:https://runner.example', 'ghu_1')
    mocked.getInstallations.mockResolvedValue({ installations: [installation] })
    mocked.getScopes.mockResolvedValue({ installation_id: 7, paused: false, scopes: [] })
    mocked.getRepos.mockResolvedValue({ repos: [] })
    const store = useAppConfigStore()
    await store.openInstallation(7)
    mocked.setFlow.mockResolvedValueOnce({ enabled: true, action: 'enabled' })
    const body = { enabled: true as const, board: { owner: 'acme', repo: 'api' } }
    expect(await store.setFlow({ kind: 'repo', id: '1' }, body)).toBe(true)
    expect(mocked.setFlow).toHaveBeenCalledWith('ghu_1', 7, { kind: 'repo', id: '1' }, body)
    expect(mocked.getScopes).toHaveBeenCalledTimes(2)

    mocked.setFlow.mockRejectedValueOnce(
      failure(422, 'el board es de otra, no de la cuenta de la instalación'),
    )
    expect(await store.setFlow({ kind: 'repo', id: '1' }, body)).toBe(false)
    expect(store.error).toBe('el board es de otra, no de la cuenta de la instalación')
    expect(store.busy).toBe(false)
  })
})
