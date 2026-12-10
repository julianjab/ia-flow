import type { AppToken } from '@ia-flow/shared'
import { defineStore } from 'pinia'
import { ref } from 'vue'
import { exchangeCode } from '@/features/app-session/api'
import {
  type AppSession,
  callbackUrl,
  clearSession,
  currentSession,
  saveSession,
} from '@/features/app-session/session'

// Quién entró a la página de config: lo leen la barra y las pantallas que piden login.

export const useAppSessionStore = defineStore('app-session', () => {
  const session = ref<AppSession | null>(currentSession())

  /** Cambia el `code` del callback por la sesión y la guarda. */
  async function finishLogin(code: string): Promise<AppSession> {
    const token: AppToken = await exchangeCode(code, callbackUrl())
    session.value = saveSession(token)
    return session.value
  }

  function logout() {
    clearSession()
    session.value = null
  }

  return { session, finishLogin, logout }
})
