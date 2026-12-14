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
 * Toda llamada al otro lado pasa por `OwnRunnerClient` (la guarda contra SSRF).
 */
import { createHmac, randomBytes, randomUUID } from 'node:crypto'
import { AppInfoSchema } from '@ia-flow/shared'
import { createLogger } from '@ia-flow/telemetry'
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

const log = createLogger('ia-flow-runner-v2.own-runners')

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
  get(installationId: number): OwnRunner | undefined
  save(installationId: number, url: string, secret: string, at: string): void
  remove(installationId: number): boolean
  noteForward(installationId: number, at: string, error: string | undefined): void
}

/** La URL no sirve como runner propio de esa instalación: el registro responde 422. */
export class RunnerRejectedError extends Error {}

export interface Registration {
  url: string
  secret: string
  rotated: boolean
}

/** La firma de un reenvío: `sha256=<hex>` del HMAC-SHA256 de `${timestamp}.${cuerpo crudo}` con
 *  el secreto. El timestamp (segundos unix) va además en `x-ia-flow-forward-timestamp`. */
export function forwardSignature(secret: string, body: string | Buffer, timestamp: number): string {
  return `sha256=${createHmac('sha256', secret).update(`${timestamp}.`).update(body).digest('hex')}`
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
}

export class OwnRunners {
  private readonly now: () => Date
  private readonly newSecret: () => string

  constructor(private readonly options: OwnRunnersOptions) {
    this.now = options.now ?? (() => new Date())
    this.newSecret = options.newSecret ?? (() => randomBytes(32).toString('hex'))
  }

  of(installationId: number): Pick<OwnRunner, 'url'> | undefined {
    const runner = this.options.store.get(installationId)
    return runner ? { url: runner.url } : undefined
  }

  /** Verifica la URL y la registra (o rota el secreto). Un motivo para no hacerlo es
   *  `RunnerRejectedError`, con un mensaje propio: nada de lo que contestó el otro lado. */
  async register(installationId: number, url: string): Promise<Registration> {
    await this.verify(installationId, url)
    const { store } = this.options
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
