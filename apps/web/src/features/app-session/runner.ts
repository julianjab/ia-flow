/**
 * A qué runner habla la página de config (T82). Por omisión, el del build (`VITE_APP_API`); quien
 * tenga su propio runner lo elige acá —o llega con `?runner=<url>`— y queda en este navegador. Otro
 * runner es otra App: cambiarlo cierra la sesión, porque el login de una no vale en la otra.
 */
import { pointAt } from '@/features/app-session/api'
import { clearSession } from '@/features/app-session/session'

const RUNNER_KEY = 'ia-flow:app:runner'

/** La URL sin la barra final: `https://runner.acme.dev`. */
const trim = (url: string) => url.replace(/\/+$/, '')

/** El runner del build. Vacío: esta misma página (el dev server proxea `/api`). */
export function defaultRunner(): string {
  return trim(import.meta.env.VITE_APP_API ?? '')
}

/** Una URL http(s) sin query ni fragmento, o `null` si no lo es. */
export function normalizeRunnerUrl(raw: string): string | null {
  let url: URL
  try {
    url = new URL(raw.trim())
  } catch {
    return null
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null
  if (url.search || url.hash || url.username || url.password) return null
  return trim(url.toString())
}

function stored(): string | null {
  try {
    return localStorage.getItem(RUNNER_KEY)
  } catch {
    return null
  }
}

/** El runner elegido en este navegador, o el del build. */
export function runnerUrl(): string {
  return stored() ?? defaultRunner()
}

export function isDefaultRunner(): boolean {
  return runnerUrl() === defaultRunner()
}

/**
 * Elige el runner (`null` o el del build: vuelve al de siempre) y apunta las llamadas a él. Si
 * cambió, cierra la sesión. Devuelve si cambió.
 */
export function setRunnerUrl(url: string | null): boolean {
  const next = url === null ? defaultRunner() : trim(url)
  const changed = next !== runnerUrl()
  try {
    if (next === defaultRunner()) localStorage.removeItem(RUNNER_KEY)
    else localStorage.setItem(RUNNER_KEY, next)
  } catch {
    // Sin storage: vale para esta pestaña.
  }
  pointAt(next)
  if (changed) clearSession()
  return changed
}

/**
 * `?runner=<url>` en la dirección: lo elige y lo saca de la barra (que un link compartido no lo
 * repita al recargar). Uno inválido se ignora.
 */
export function takeRunnerFromQuery(location: Location = window.location): void {
  const params = new URLSearchParams(location.search)
  const raw = params.get('runner')
  if (raw === null) return
  const url = normalizeRunnerUrl(raw)
  if (url) setRunnerUrl(url)
  params.delete('runner')
  const query = params.toString()
  history.replaceState(
    history.state,
    '',
    `${location.pathname}${query ? `?${query}` : ''}${location.hash}`,
  )
}
