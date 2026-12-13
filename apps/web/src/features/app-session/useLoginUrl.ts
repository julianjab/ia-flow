import { computed, onMounted, ref } from 'vue'
import { getAppInfo } from '@/features/app-session/api'
import { loginUrl } from '@/features/app-session/session'

/**
 * El link de «Entrar con GitHub» con la App del runner elegido (`/api/app/info`). Mientras llega, o
 * si el runner no lo publica todavía, el client id del build. `null`: no hay con qué entrar.
 */
export function useLoginUrl(returnTo?: () => string) {
  const clientId = ref<string | undefined>(import.meta.env.VITE_APP_CLIENT_ID)
  onMounted(async () => {
    try {
      clientId.value = (await getAppInfo()).client_id
    } catch {
      // Un runner sin /api/app/info: queda el del build.
    }
  })
  return computed(() => (clientId.value ? loginUrl(clientId.value, returnTo?.()) : null))
}
