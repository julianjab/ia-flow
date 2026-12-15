/**
 * Los runners propios de las instalaciones (B7, PLAN-app §2), vistos desde el runner compartido:
 *
 * - **Registrar** (`register`): la URL tiene que responder `GET <url>/api/app/info` declarando que
 *   atiende la instalación (`serves_installation`). Se genera un secreto de registro (32 bytes) que
 *   sale una sola vez; registrar de nuevo lo rota y el anterior deja de valer.
 * - **Reenviar** (`forward`): un webhook de una instalación registrada no entra al engine del
 *   compartido; va al runner propio, `POST <url>/api/app/forwarded`, con el cuerpo crudo, los
 *   headers de GitHub y la firma HMAC-SHA256 del cuerpo con el secreto de registro, en el mismo
 *   esquema que GitHub (`x-ia-flow-forward-signature: sha256=<hex>`). Si no contesta, un reintento
 *   y se anota el fallo en la fila (sin timers).
 *
 * - **Emitir su token** (`issueToken`, B7b): el propio no tiene la clave de la App; para escribir
 *   en GitHub pide el token de SU instalación, firmando con el mismo secreto de registro
 *   (`http/runnerSignature.ts`, con un nonce y el alcance `POST /api/app/installations/<i>/runner/
 *   token`). Sale el de esa instalación y sólo esa, con el `expires_at` de GitHub; el mismo pedido
 *   (su nonce) no se atiende dos veces (`SeenNonces`, en memoria: si el compartido se reinicia,
 *   un pedido capturado podría repetirse una vez dentro de su ventana). El token nunca va a un log.
 *
 * Toda llamada al otro lado pasa por `OwnRunnerClient` (la guarda contra SSRF).
 */
import { randomBytes, randomUUID } from 'node:crypto'
import type { InstallationToken } from '@ia-flow/github-auth'
import { AppInfoSchema, type AppRunnerToken } from '@ia-flow/shared'
import { createLogger } from '@ia-flow/telemetry'
import { NotAnAppError } from '../github/InstallationClients.js'
import {
  FORWARD_WINDOW_SECONDS,
  requestScope,
  runnerTokenPath,
  type StampedRequest,
  stampedSignature,
  stampInWindow,
  verifyStamped,
} from '../http/runnerSignature.js'
import {
  FORWARD_SIGNATURE_HEADER,
  FORWARD_TIMESTAMP_HEADER,
  FORWARDED_PATH,
} from '../http/server.js'
import type { Delivery } from '../intake/dispatch.js'
import {
  type OwnRunnerClient,
  RunnerUnreachableError,
  UrlNotAllowedError,
} from './OwnRunnerClient.js'
import { SeenNonces } from './SeenNonces.js'
import { TokenRateLimit } from './TokenRateLimit.js'

const log = createLogger('ia-flow-runner-v2.own-runners')

/** El nonce de un pedido de token: hex, de 16 a 64 bytes. */
const NONCE = /^[0-9a-f]{32,128}$/

/** Cuántas veces se intenta un reenvío (el primero y un reintento, sin espera). */
const FORWARD_ATTEMPTS = 2

export interface OwnRunner {
  installationId: number
  url: string
  /** El secreto de registro: firma cada reenvío. Nunca sale salvo en la respuesta del PUT. */
  secret: string
  createdAt: string
  rotatedAt: string
  lastForwardAt?: string
  lastForwardError?: string
}

/** Dónde se guardan (`storage/SqliteAppRunners.ts`). */
export interface OwnRunnerStore {
  /** Si puede guardar un secreto (cifrado en reposo, T220). Sin eso, no se registra nada. */
  canStoreSecrets(): boolean
  get(installationId: number): OwnRunner | undefined
  save(installationId: number, url: string, secret: string, at: string): void
  remove(installationId: number): boolean
  noteForward(installationId: number, at: string, error: string | undefined): void
}

/** La URL no sirve como runner propio de esa instalación: el registro responde 422. */
export class RunnerRejectedError extends Error {}

/** Un pedido de token que no vale (firma, ventana, instalación sin runner propio): 401, con un
 *  mensaje que no dice cuál de todos. */
export class TokenRequestRefusedError extends Error {}
/** Un pedido de token autenticado, pero por encima del cupo de su instalación. */
export class TokenRateLimitedError extends Error {
  constructor(readonly retryAfterSeconds: number) {
    super(`demasiados pedidos de token: reintentá en ${retryAfterSeconds} s`)
  }
}

/** El compartido no tiene con qué cifrar el secreto de registro (`IA_FLOW_APP_SECRETS_KEY`): 503. */
export class SecretsUnavailableError extends Error {}

/** El compartido no puede emitir tokens (no es una App, o no se le dio cómo): 503. */
export class TokenUnavailableError extends Error {}

/** GitHub no canjeó el token (la App perdió la instalación, GitHub caído): 502. */
export class TokenNotIssuedError extends Error {}

export interface Registration {
  url: string
  secret: string
  rotated: boolean
}

/** La firma de un reenvío: `sha256=<hex>` del HMAC-SHA256 de `${timestamp}.${cuerpo crudo}` con
 *  el secreto. El timestamp (segundos unix) va además en `x-ia-flow-forward-timestamp`. */
export function forwardSignature(secret: string, body: string | Buffer, timestamp: number): string {
  return stampedSignature(secret, timestamp, body)
}

/** El `installation.id` de un webhook de la App, si lo trae. */
export function installationOfDelivery(delivery: Delivery): number | undefined {
  const installation = delivery.payload.installation as { id?: unknown } | undefined
  return typeof installation?.id === 'number' ? installation.id : undefined
}

export interface OwnRunnersOptions {
  store: OwnRunnerStore
  client: OwnRunnerClient
  now?: () => Date
  /** El secreto nuevo (32 bytes en hex). Inyectable en tests. */
  newSecret?: () => string
  /** El cupo de pedidos de token por instalación (default: `TokenRateLimit` con sus valores). */
  tokenRateLimit?: TokenRateLimit
  /** El token de una instalación con la App de este runner (`InstallationClients.tokenFor`). Sin
   *  esto, `issueToken` es `TokenUnavailableError`. */
  tokens?: (installationId: number) => Promise<InstallationToken>
}

/** Un pedido de token tal cual llegó: los headers crudos y el cuerpo. */
export type TokenRequest = Omit<StampedRequest, 'scope'>

export class OwnRunners {
  private readonly now: () => Date
  private readonly newSecret: () => string
  /** Los nonces de los pedidos de token ya atendidos (en memoria: un reinicio los olvida). */
  private readonly nonces = new SeenNonces(FORWARD_WINDOW_SECONDS)
  /** El cupo de tokens por instalación: se consulta sólo con un pedido autenticado. */
  private readonly rate: TokenRateLimit

  constructor(private readonly options: OwnRunnersOptions) {
    this.now = options.now ?? (() => new Date())
    this.newSecret = options.newSecret ?? (() => randomBytes(32).toString('hex'))
    this.rate = options.tokenRateLimit ?? new TokenRateLimit()
  }

  of(installationId: number): Pick<OwnRunner, 'url'> | undefined {
    const runner = this.options.store.get(installationId)
    return runner ? { url: runner.url } : undefined
  }

  /** Verifica la URL y la registra (o rota el secreto). Un motivo para no hacerlo es
   *  `RunnerRejectedError`, con un mensaje propio: nada de lo que contestó el otro lado. */
  async register(installationId: number, url: string): Promise<Registration> {
    const { store } = this.options
    // Antes de llamar a la URL: sin clave no hay registro posible, ni en claro.
    if (!store.canStoreSecrets()) {
      throw new SecretsUnavailableError(
        'este runner no tiene IA_FLOW_APP_SECRETS_KEY: no registra runners propios',
      )
    }
    await this.verify(installationId, url)
    const rotated = store.get(installationId) !== undefined
    const secret = this.newSecret()
    store.save(installationId, url, secret, this.now().toISOString())
    log.info('runner propio registrado', {
      'app.installation': installationId,
      'app.runner_url': url,
      'app.rotated': rotated,
    })
    return { url, secret, rotated }
  }

  unregister(installationId: number): boolean {
    return this.options.store.remove(installationId)
  }

  /**
   * Si el delivery es de una instalación con runner propio, lo reenvía en segundo plano y
   * devuelve `true`: el compartido no lo despacha. Si no, `false`.
   */
  forward(delivery: Delivery, raw: Buffer): boolean {
    const installationId = installationOfDelivery(delivery)
    if (installationId === undefined) return false
    const runner = this.options.store.get(installationId)
    if (!runner) return false
    void this.send(runner, delivery, raw)
    return true
  }

  /** El reenvío, con su resultado anotado. Para los tests, se puede esperar. */
  async send(runner: OwnRunner, delivery: Delivery, raw: Buffer): Promise<boolean> {
    // El propio exige un delivery id (su dedupe) y un timestamp dentro de su ventana, firmado.
    const timestamp = Math.floor(this.now().getTime() / 1000)
    const headers: Record<string, string> = {
      'content-type': 'application/json',
      'content-length': String(raw.length),
      'x-github-event': delivery.event,
      'x-github-delivery': delivery.id ?? randomUUID(),
      [FORWARD_TIMESTAMP_HEADER]: String(timestamp),
      [FORWARD_SIGNATURE_HEADER]: forwardSignature(runner.secret, raw, timestamp),
    }
    let failure = 'no respondió'
    for (let attempt = 1; attempt <= FORWARD_ATTEMPTS; attempt++) {
      try {
        await this.options.client.call(runner.url, FORWARDED_PATH.slice(1), {
          method: 'POST',
          headers,
          body: raw,
        })
        this.options.store.noteForward(runner.installationId, this.now().toISOString(), undefined)
        return true
      } catch (error) {
        failure = (error as Error).message
        // Una URL que dejó de estar permitida no mejora reintentando.
        if (error instanceof UrlNotAllowedError) break
      }
    }
    this.options.store.noteForward(runner.installationId, this.now().toISOString(), failure)
    log.warn('el reenvío al runner propio falló', {
      'app.installation': runner.installationId,
      'app.runner_url': runner.url,
      'github.event': delivery.event,
      ...(delivery.id ? { 'github.delivery': delivery.id } : {}),
      'error.message': failure,
    })
    return false
  }

  /**
   * El token de `installationId` para su runner propio, si el pedido viene firmado con el secreto
   * de registro de ESA instalación, para esta ruta y dentro de la ventana. Si no,
   * `TokenRequestRefusedError` (sin decir si la instalación está registrada).
   */
  async issueToken(installationId: number, request: TokenRequest): Promise<AppRunnerToken> {
    const refused = this.refusal(installationId, request)
    if (refused) {
      log.warn('pedido de token rechazado', {
        'app.installation': installationId,
        'app.reason': refused,
      })
      throw new TokenRequestRefusedError(refused)
    }
    const allowed = this.rate.take(installationId, this.now().getTime())
    if (!allowed.ok) {
      log.warn('pedido de token por encima del cupo', { 'app.installation': installationId })
      throw new TokenRateLimitedError(allowed.retryAfterSeconds)
    }
    const { tokens } = this.options
    if (!tokens) throw new TokenUnavailableError('este runner no emite tokens de instalación')
    let issued: InstallationToken
    try {
      issued = await tokens(installationId)
    } catch (error) {
      if (error instanceof NotAnAppError) throw new TokenUnavailableError(error.message)
      // El mensaje es de GitHub al rechazar el canje: nunca trae un token.
      log.warn('GitHub no emitió el token del runner propio', {
        'app.installation': installationId,
        'error.message': (error as Error).message,
      })
      throw new TokenNotIssuedError(`GitHub no emitió el token de la instalación ${installationId}`)
    }
    log.info('token emitido para el runner propio', {
      'app.installation': installationId,
      'app.token_expires_at': issued.expiresAt,
    })
    return { token: issued.token, expires_at: issued.expiresAt }
  }

  /**
   * Por qué un pedido de token no vale, o `undefined`. Sin runner propio, la misma respuesta que
   * con la firma mala (no se revela qué está registrado). El nonce se anota sólo con la firma
   * buena: nadie sin el secreto puede gastar el de otro.
   */
  private refusal(installationId: number, request: TokenRequest): string | undefined {
    const runner = this.options.store.get(installationId)
    const nowMs = this.now().getTime()
    const timestamp = stampInWindow(request.timestamp, nowMs)
    if (timestamp === undefined) return 'timestamp fuera de la ventana'
    const nonce = request.nonce
    if (!runner || nonce === undefined || !NONCE.test(nonce)) return 'firma inválida'
    const scope = requestScope('POST', runnerTokenPath(installationId))
    if (verifyStamped(runner.secret, { ...request, scope }, nowMs) !== 'ok') return 'firma inválida'
    const fresh = this.nonces.claim(installationId, nonce, timestamp, Math.floor(nowMs / 1000))
    return fresh ? undefined : 'pedido repetido'
  }

  private async verify(installationId: number, url: string): Promise<void> {
    let body: unknown
    try {
      const response = await this.options.client.call(url, 'api/app/info', {
        method: 'GET',
        headers: { accept: 'application/json' },
      })
      body = JSON.parse(response.body.toString('utf-8'))
    } catch (error) {
      if (error instanceof UrlNotAllowedError) throw new RunnerRejectedError(error.message)
      const why = error instanceof RunnerUnreachableError ? error.message : 'no respondió JSON'
      throw new RunnerRejectedError(`el runner ${why}`)
    }
    const info = AppInfoSchema.safeParse(body)
    if (!info.success || info.data.serves_installation !== installationId) {
      throw new RunnerRejectedError(`el runner no declara la instalación ${installationId}`)
    }
  }
}
