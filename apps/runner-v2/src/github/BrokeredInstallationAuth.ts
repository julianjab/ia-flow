/**
 * La identidad de GitHub de un runner propio (B7b): no tiene la clave de la App, así que le pide
 * el token de SU instalación al runner compartido, `POST <sharedRunnerUrl>/api/app/installations/
 * <i>/runner/token`, firmado con el secreto de registro (`IA_FLOW_APP_FORWARD_SECRET`) sobre
 * `${ts}.${nonce}.POST <ruta>.${cuerpo}` (`http/runnerSignature.ts`), con un nonce nuevo en cada
 * pedido: el compartido no atiende dos veces el mismo.
 *
 * Lo cachea hasta 5 min antes del `expires_at` que dio GitHub y lo renueva al pedirlo, sin timers.
 * Dos pedidos a la vez comparten la misma llamada. El token nunca va a un log ni a un error.
 */

import { randomBytes } from 'node:crypto'
import type { GithubAuth } from '@ia-flow/github-auth'
import { AppRunnerTokenSchema } from '@ia-flow/shared'
import { createLogger } from '@ia-flow/telemetry'
import {
  RUNNER_TOKEN_NONCE_HEADER,
  RUNNER_TOKEN_SIGNATURE_HEADER,
  RUNNER_TOKEN_TIMESTAMP_HEADER,
  requestScope,
  runnerTokenPath,
  stampedSignature,
} from '../http/runnerSignature.js'

const log = createLogger('ia-flow-runner-v2.brokered-auth')

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1'])

/** Por qué `url` no sirve como runner compartido, o `undefined` si sirve: `https`, sin
 *  credenciales; `http` sólo en loopback y con el flag de desarrollo
 *  (`IA_FLOW_APP_ALLOW_LOOPBACK_RUNNERS=1`). Puro. */
export function sharedRunnerUrlProblem(raw: string, allowLoopback: boolean): string | undefined {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return 'no es una URL'
  }
  if (url.username || url.password) return 'lleva credenciales'
  if (url.protocol === 'https:') return undefined
  const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase()
  if (url.protocol === 'http:' && allowLoopback && LOOPBACK_HOSTS.has(host)) return undefined
  return `sólo https (llegó ${url.protocol}${allowLoopback ? '' : '; http sólo en loopback con IA_FLOW_APP_ALLOW_LOOPBACK_RUNNERS=1'})`
}

/** El compartido rechazó el pedido o no lo pudo atender. El mensaje es propio: nunca un token. */
export class BrokeredTokenError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message)
  }
}

export interface BrokeredInstallationAuthOptions {
  /** La URL base del runner compartido (`app.sharedRunnerUrl`). */
  sharedRunnerUrl: string
  /** La instalación que atiende este runner (`app.ownInstallation`). */
  installationId: number
  /** El secreto de registro (`IA_FLOW_APP_FORWARD_SECRET`). */
  secret: string
  /** Sólo desarrollo: `http://127.0.0.1|localhost|[::1]`. */
  allowLoopback?: boolean
  /** El puerto de red. Default: el `fetch` global. */
  fetchImpl?: typeof fetch
  /** El reloj (ms). */
  now?: () => number
  /** Cuánto antes del vencimiento se renueva. Default 5 min. */
  refreshMarginMs?: number
}

interface Cached {
  token: string
  expiresAtMs: number
}

export class BrokeredInstallationAuth implements GithubAuth {
  private cached: Cached | undefined
  private pending: Promise<Cached> | undefined
  private readonly endpoint: URL
  private readonly path: string

  constructor(private readonly options: BrokeredInstallationAuthOptions) {
    const problem = sharedRunnerUrlProblem(options.sharedRunnerUrl, options.allowLoopback ?? false)
    if (problem) throw new Error(`app.sharedRunnerUrl no sirve: ${problem}`)
    if (!options.secret.trim()) {
      throw new Error('el broker de tokens necesita IA_FLOW_APP_FORWARD_SECRET')
    }
    this.path = runnerTokenPath(options.installationId)
    const base = options.sharedRunnerUrl.replace(/\/+$/, '')
    this.endpoint = new URL(`${base}${this.path}`)
  }

  async getToken(): Promise<string> {
    const now = (this.options.now ?? Date.now)()
    const margin = this.options.refreshMarginMs ?? 5 * 60_000
    if (this.cached && this.cached.expiresAtMs - margin > now) return this.cached.token
    this.pending ??= this.fetchToken().finally(() => {
      this.pending = undefined
    })
    this.cached = await this.pending
    return this.cached.token
  }

  invalidate(): void {
    this.cached = undefined
  }

  private async fetchToken(): Promise<Cached> {
    const { installationId, secret } = this.options
    const body = '{}'
    const timestamp = Math.floor((this.options.now ?? Date.now)() / 1000)
    // 16 bytes aleatorios por pedido: el compartido no atiende dos veces el mismo.
    const nonce = randomBytes(16).toString('hex')
    const scope = requestScope('POST', this.path)
    const signature = stampedSignature(secret, timestamp, body, scope, nonce)
    let response: Response
    try {
      response = await (this.options.fetchImpl ?? fetch)(this.endpoint, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          [RUNNER_TOKEN_TIMESTAMP_HEADER]: String(timestamp),
          [RUNNER_TOKEN_NONCE_HEADER]: nonce,
          [RUNNER_TOKEN_SIGNATURE_HEADER]: signature,
        },
        body,
      })
    } catch {
      throw new BrokeredTokenError(
        `el runner compartido (${this.endpoint.origin}) no respondió al pedir el token de la instalación ${installationId}`,
      )
    }
    if (!response.ok) throw await this.refused(response)
    const parsed = AppRunnerTokenSchema.safeParse(await response.json().catch(() => undefined))
    const expiresAtMs = parsed.success ? new Date(parsed.data.expires_at).getTime() : Number.NaN
    if (!parsed.success || Number.isNaN(expiresAtMs)) {
      throw new BrokeredTokenError(
        `el runner compartido respondió sin { token, expires_at } para la instalación ${installationId}`,
      )
    }
    log.info('token de la instalación recibido del compartido', {
      'app.installation': installationId,
      'app.token_expires_at': parsed.data.expires_at,
    })
    return { token: parsed.data.token, expiresAtMs }
  }

  /** El error de una respuesta no-2xx: el `error` del compartido (sus mensajes son propios). */
  private async refused(response: Response): Promise<BrokeredTokenError> {
    const { installationId } = this.options
    const said = await response
      .json()
      .then((body: { error?: unknown }) => (typeof body?.error === 'string' ? body.error : ''))
      .catch(() => '')
    const detail = said ? `: ${said}` : ''
    const hint =
      response.status === 401
        ? ' — revisá IA_FLOW_APP_FORWARD_SECRET (registrar de nuevo lo rota), que la instalación siga registrada en el compartido y el reloj de esta máquina'
        : ''
    return new BrokeredTokenError(
      `el runner compartido rechazó el token de la instalación ${installationId} (HTTP ${response.status}${detail})${hint}`,
      response.status,
    )
  }
}
