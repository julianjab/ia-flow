import type {
  AppFlowRequest,
  AppInfo,
  AppInstallation,
  AppRepo,
  AppScopeKind,
  AppScopeSummary,
} from '@ia-flow/shared'
import { isAxiosError } from 'axios'
import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { serverTarget } from '@/composables/useServerTarget'
import * as api from './api'
import {
  authorizeUrl,
  CALLBACK_PATH,
  type CallbackCheck,
  checkCallback,
  newState,
  readToken,
  savePending,
  saveToken,
  takePending,
} from './session'

// El estado de la App de configuración: la sesión de la persona (su token de la App, uno por
// runner), sus instalaciones y, de la abierta, los ámbitos y los repos. Todo se pide al abrir una
// pantalla o al terminar una acción; nada se refresca solo.

/** El runner al que se le habla, como clave del token guardado. */
const server = () => serverTarget().base || window.location.origin

/** El mensaje de un error de la API: el que pone el runner, o el de la red. */
export function failureOf(err: unknown): string {
  if (isAxiosError(err)) {
    const body = err.response?.data as { error?: unknown } | undefined
    if (typeof body?.error === 'string') return body.error
    if (err.response) return `el runner respondió ${err.response.status}`
    return 'el runner no responde'
  }
  return err instanceof Error ? err.message : String(err)
}

const unauthorized = (err: unknown) => isAxiosError(err) && err.response?.status === 401

export const useAppConfigStore = defineStore('app-config', () => {
  const token = ref<string | null>(readToken(server()))
  const info = ref<AppInfo | null>(null)
  const installations = ref<AppInstallation[] | null>(null)
  const installationId = ref<number | null>(null)
  const scopes = ref<AppScopeSummary[] | null>(null)
  const repos = ref<AppRepo[] | null>(null)
  const error = ref<string | null>(null)
  const busy = ref(false)

  const installation = computed(
    () => installations.value?.find((i) => i.id === installationId.value) ?? null,
  )
  const canAdmin = computed(() => installation.value?.can_admin === true)

  function setToken(next: string | null): void {
    token.value = next
    saveToken(server(), next)
  }

  /** Sin sesión: lo de la persona se borra y la pantalla vuelve a «Entrar con GitHub». */
  function logout(): void {
    setToken(null)
    installations.value = null
    scopes.value = null
    repos.value = null
  }

  /** Corre una llamada de la persona: un 401 es la sesión vencida, no un error de la pantalla. */
  async function guarded<T>(call: (token: string) => Promise<T>): Promise<T | null> {
    const current = token.value
    if (!current) return null
    error.value = null
    try {
      return await call(current)
    } catch (err) {
      if (unauthorized(err)) logout()
      else error.value = failureOf(err)
      return null
    }
  }

  async function loadInfo(): Promise<AppInfo | null> {
    try {
      info.value = await api.getAppInfo()
    } catch (err) {
      error.value = failureOf(err)
    }
    return info.value
  }

  /** «Entrar con GitHub»: la URL a la que ir, con el `state` guardado para el callback. */
  async function loginUrl(back: string): Promise<string | null> {
    const app = info.value ?? (await loadInfo())
    if (!app?.client_id) return null
    const state = newState()
    savePending({ state, back })
    return authorizeUrl(app.client_id, state, `${window.location.origin}${CALLBACK_PATH}`)
  }

  /** La vuelta de GitHub: canjea el `code` si el `state` es el nuestro. */
  async function finishLogin(query: {
    code?: string
    state?: string
    error?: string
  }): Promise<CallbackCheck> {
    const check = checkCallback(query, takePending())
    if (!check.ok) return check
    const { access_token } = await api.exchangeCode(check.code)
    setToken(access_token)
    return check
  }

  async function loadInstallations(): Promise<void> {
    const result = await guarded((t) => api.getInstallations(t))
    if (result) installations.value = result.installations
  }

  /** Abre una instalación: sus ámbitos y sus repos, a la vez. */
  async function openInstallation(id: number): Promise<void> {
    if (installationId.value !== id) {
      scopes.value = null
      repos.value = null
    }
    installationId.value = id
    if (!installations.value) await loadInstallations()
    const [scopeList, repoList] = await Promise.all([
      guarded((t) => api.getScopes(t, id)),
      guarded((t) => api.getRepos(t, id)),
    ])
    if (scopeList) scopes.value = scopeList.scopes
    if (repoList) repos.value = repoList.repos
  }

  /** Prende, apaga, separa o vuelve un ámbito, y relee la instalación. `false` si falló. */
  async function setFlow(
    scope: { kind: AppScopeKind; id: string },
    body: AppFlowRequest,
  ): Promise<boolean> {
    const id = installationId.value
    if (id === null) return false
    busy.value = true
    try {
      const result = await guarded((t) => api.setFlow(t, id, scope, body))
      if (!result) return false
      await openInstallation(id)
      return true
    } finally {
      busy.value = false
    }
  }

  return {
    token,
    info,
    installations,
    installationId,
    installation,
    canAdmin,
    scopes,
    repos,
    error,
    busy,
    loadInfo,
    loginUrl,
    finishLogin,
    logout,
    loadInstallations,
    openInstallation,
    setFlow,
  }
})
