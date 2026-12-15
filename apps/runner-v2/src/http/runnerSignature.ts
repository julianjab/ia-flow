/**
 * La firma entre el runner compartido y el runner propio de una instalación (B7): HMAC-SHA256 con
 * el secreto de registro, en el esquema de GitHub (`sha256=<hex>`), sobre
 *
 *   `${timestamp}.${cuerpo}`              un webhook reenviado (`POST /api/app/forwarded`)
 *   `${timestamp}.${nonce}.${scope}.${cuerpo}`
 *                                         el pedido del token (B7b): `scope` es `MÉTODO /ruta`,
 *                                         así una firma no sirve para otra ruta ni otra
 *                                         instalación; `nonce`, aleatorio por pedido, para que el
 *                                         que verifica rechace el mismo pedido repetido
 *
 * El timestamp (segundos unix) viaja en su header y tiene que caer en la ventana de ±5 min del que
 * verifica: una firma capturada no se puede repetir más tarde. Dentro de la ventana, al reenvío lo
 * cubre el dedupe por delivery id y al token, el nonce. Puro: sin I/O.
 */
import { createHmac } from 'node:crypto'
import { GithubWebhookVerifier } from '@ia-flow/github-webhook'

/** Cuánto puede diferir el timestamp de un pedido firmado del reloj del que lo verifica, para cada
 *  lado. */
export const FORWARD_WINDOW_SECONDS = 300

/** El token de una instalación que el compartido le emite al propio (B7b). */
export const RUNNER_TOKEN_TIMESTAMP_HEADER = 'x-ia-flow-runner-timestamp'
export const RUNNER_TOKEN_SIGNATURE_HEADER = 'x-ia-flow-runner-signature'
/** Aleatorio por pedido (16 bytes en hex): entra en la firma y no se acepta dos veces. */
export const RUNNER_TOKEN_NONCE_HEADER = 'x-ia-flow-runner-nonce'

/** La ruta del token de `installationId`, como se firma y se llama. */
export function runnerTokenPath(installationId: number): string {
  return `/api/app/installations/${installationId}/runner/token`
}

/** El alcance firmado de un pedido: `MÉTODO /ruta`. */
export function requestScope(method: string, path: string): string {
  return `${method.toUpperCase()} ${path}`
}

/** Los bytes que se firman: `${timestamp}.` y, si están, `${nonce}.` y `${scope}.`, antes del
 *  cuerpo. */
export function signedBytes(
  timestamp: number,
  body: string | Buffer,
  scope?: string,
  nonce?: string,
): Buffer {
  const prefix = [timestamp, nonce, scope].filter((part) => part !== undefined).join('.')
  return Buffer.concat([
    Buffer.from(`${prefix}.`),
    typeof body === 'string' ? Buffer.from(body) : body,
  ])
}

/** `sha256=<hex>` del HMAC-SHA256 de lo firmado con `secret`. */
export function stampedSignature(
  secret: string,
  timestamp: number,
  body: string | Buffer,
  scope?: string,
  nonce?: string,
): string {
  return `sha256=${createHmac('sha256', secret)
    .update(signedBytes(timestamp, body, scope, nonce))
    .digest('hex')}`
}

/** El timestamp de un header, si es un entero y está dentro de la ventana de `nowMs`. */
export function stampInWindow(raw: string | undefined, nowMs: number): number | undefined {
  const timestamp = Number(raw)
  if (raw === undefined || raw.trim() === '' || !Number.isInteger(timestamp)) return undefined
  const nowSeconds = Math.floor(nowMs / 1000)
  return Math.abs(nowSeconds - timestamp) > FORWARD_WINDOW_SECONDS ? undefined : timestamp
}

export interface StampedRequest {
  /** El header del timestamp, crudo. */
  timestamp: string | undefined
  /** El header de la firma, crudo. */
  signature: string | undefined
  body: Buffer
  scope?: string
  /** El nonce del pedido, crudo (si el esquema lo lleva). */
  nonce?: string
}

/** Por qué un pedido firmado no vale, o `ok`. La comparación es timing-safe. */
export type StampVerdict = 'ok' | 'stale' | 'invalid'

export function verifyStamped(
  secret: string,
  request: StampedRequest,
  nowMs: number,
): StampVerdict {
  const timestamp = stampInWindow(request.timestamp, nowMs)
  if (timestamp === undefined) return 'stale'
  const signed = signedBytes(timestamp, request.body, request.scope, request.nonce)
  return new GithubWebhookVerifier(secret).verify(signed, request.signature) ? 'ok' : 'invalid'
}
