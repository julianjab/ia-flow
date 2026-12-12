/**
 * El login de GitHub en la página de config de la App: el token de usuario (8 h) y quién es. Vive
 * en este navegador; el backend sólo lo usa para saber quién pide y qué administra. Ir a GitHub y
 * volver lleva un `state` al azar, para que un callback que no salió de acá no inicie sesión.
 */
import type { AppToken } from '@ia-flow/shared'
import axios from 'axios'

const SESSION_KEY = 'ia-flow:app:session'
const STATE_KEY = 'ia-flow:app:oauth-state'
const RETURN_KEY = 'ia-flow:app:return-to'

export interface AppSession {
  token: string
  login: string
  /** Epoch ms en que vence, si GitHub lo dijo. */
  expires_at?: number
}

function read(): AppSession | null {
  try {
    const raw = localStorage.getItem(SESSION_KEY)
    if (!raw) return null
    const session = JSON.parse(raw) as AppSession
    if (session.expires_at && session.expires_at < Date.now()) return null
    return session
  } catch {
    return null
  }
}

export function currentSession(): AppSession | null {
  return read()
}

export function saveSession(token: AppToken): AppSession {
  const session: AppSession = {
    token: token.access_token,
    login: token.login,
    ...(token.expires_in ? { expires_at: Date.now() + token.expires_in * 1000 } : {}),
  }
  localStorage.setItem(SESSION_KEY, JSON.stringify(session))
  return session
}

export function clearSession(): void {
  localStorage.removeItem(SESSION_KEY)
}

/** A dónde vuelve GitHub: tiene que ser EXACTAMENTE el Callback URL de la App. */
export function callbackUrl(): string {
  return new URL(`${import.meta.env.BASE_URL}auth/callback`, window.location.origin).toString()
}

/** La URL de GitHub para entrar, con un `state` guardado para comparar al volver. `returnTo` es la
 *  ruta de esta página a la que se vuelve después (la que pidió el login). */
export function loginUrl(clientId: string, returnTo?: string): string {
  const state = crypto.randomUUID()
  sessionStorage.setItem(STATE_KEY, state)
  if (returnTo) sessionStorage.setItem(RETURN_KEY, returnTo)
  else sessionStorage.removeItem(RETURN_KEY)
  const url = new URL('https://github.com/login/oauth/authorize')
  url.searchParams.set('client_id', clientId)
  url.searchParams.set('redirect_uri', callbackUrl())
  url.searchParams.set('state', state)
  return url.toString()
}

/** A qué ruta volver tras entrar, una sola vez. Sólo una ruta de esta página (`/…`, no `//host`). */
export function takeReturnTo(): string | null {
  const path = sessionStorage.getItem(RETURN_KEY)
  sessionStorage.removeItem(RETURN_KEY)
  return path?.startsWith('/') && !path.startsWith('//') ? path : null
}

/**
 * Si el callback es de un login que salió de acá. GitHub no manda `state` cuando la persona llega
 * desde instalar la App (`setup_action`): ese viaje empezó en GitHub, no en esta página.
 */
export function callbackIsOurs(query: URLSearchParams): boolean {
  const expected = sessionStorage.getItem(STATE_KEY)
  sessionStorage.removeItem(STATE_KEY)
  const state = query.get('state')
  if (state) return state === expected
  return query.has('setup_action')
}

/** Cada request al backend de la App lleva el login, si hay. */
export function attachSession(): void {
  axios.interceptors.request.use((config) => {
    const session = read()
    if (session) config.headers.set('x-github-token', session.token)
    return config
  })
}
