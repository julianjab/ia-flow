// El login de la App: el OAuth de personas de la GitHub App del runner (no el device flow de la
// bandeja). «Entrar con GitHub» lleva a GitHub con un `state` al azar; GitHub vuelve a
// `/configurar/entrar` con `code` y `state`, y esa página canjea el `code` en el runner sólo si el
// `state` es el que salió de esta pestaña (así nadie nos hace canjear un `code` ajeno).
//
// El token queda en este navegador, uno por runner, y no se renueva: cuando vence, el runner
// contesta 401 y se vuelve a entrar. El `refresh_token` nunca sale del runner.

const AUTHORIZE_URL = 'https://github.com/login/oauth/authorize'
/** La ruta del callback: la que se registra como Callback URL de la GitHub App (T237). */
export const CALLBACK_PATH = '/configurar/entrar'

const STATE_KEY = 'ia-flow:app-login'
const tokenKey = (server: string) => `ia-flow:app-token:${server}`

/** Lo que espera el callback: el `state` que salió y a dónde volver después de entrar. */
export interface PendingLogin {
  state: string
  back: string
}

/** Un `state` que no se adivina: 128 bits al azar, en hex. */
export function newState(
  random: (bytes: Uint8Array) => Uint8Array = (b) => crypto.getRandomValues(b),
): string {
  return Array.from(random(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')).join(
    '',
  )
}

/** La URL de GitHub para entrar a la App. */
export function authorizeUrl(clientId: string, state: string, redirectUri: string): string {
  const params = new URLSearchParams({ client_id: clientId, state, redirect_uri: redirectUri })
  return `${AUTHORIZE_URL}?${params}`
}

/** Sólo una ruta propia: un `back` que sale del sitio se descarta. */
export function safeBack(back: string | undefined): string {
  return back?.startsWith('/') && !back.startsWith('//') ? back : '/configurar'
}

/**
 * El resultado de volver de GitHub: el `code` para canjear, o por qué no. `error` lo pone GitHub
 * (la persona canceló); `state` distinto o sin login pendiente, alguien armó la URL.
 */
export type CallbackCheck =
  | { ok: true; code: string; back: string }
  | { ok: false; reason: 'denied' | 'state' | 'code' }

export function checkCallback(
  query: { code?: string; state?: string; error?: string },
  pending: PendingLogin | null,
): CallbackCheck {
  if (query.error) return { ok: false, reason: 'denied' }
  if (!pending || !query.state || query.state !== pending.state)
    return { ok: false, reason: 'state' }
  if (!query.code) return { ok: false, reason: 'code' }
  return { ok: true, code: query.code, back: safeBack(pending.back) }
}

// El almacenamiento puede no estar (modo privado, cookies bloqueadas): sin él, el login vale
// mientras la pestaña siga en la misma página.

function read(storage: () => Storage, key: string): string | null {
  try {
    return storage().getItem(key)
  } catch {
    return null
  }
}

function write(storage: () => Storage, key: string, value: string | null): void {
  try {
    if (value === null) storage().removeItem(key)
    else storage().setItem(key, value)
  } catch {
    /* sin almacenamiento */
  }
}

/** El login que salió de esta pestaña: en `sessionStorage`, porque GitHub vuelve a la misma. */
export function savePending(pending: PendingLogin): void {
  write(() => sessionStorage, STATE_KEY, JSON.stringify(pending))
}

/** Lee y borra el login pendiente: un `state` se usa una sola vez. */
export function takePending(): PendingLogin | null {
  const raw = read(() => sessionStorage, STATE_KEY)
  write(() => sessionStorage, STATE_KEY, null)
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw) as Partial<PendingLogin>
    return typeof parsed.state === 'string' && typeof parsed.back === 'string'
      ? { state: parsed.state, back: parsed.back }
      : null
  } catch {
    return null
  }
}

export function readToken(server: string): string | null {
  return read(() => localStorage, tokenKey(server))
}

export function saveToken(server: string, token: string | null): void {
  write(() => localStorage, tokenKey(server), token)
}
