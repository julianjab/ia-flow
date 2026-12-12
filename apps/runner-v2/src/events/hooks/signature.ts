/**
 * La firma de un webhook genérico: `X-Ia-Flow-Signature: sha256=<hex>`, el HMAC-SHA256 con el
 * secreto de la fuente sobre `<timestamp>.<body crudo>`, y `X-Ia-Flow-Timestamp` en segundos
 * Unix. El timestamp entra en la firma para que una entrega capturada no se pueda reenviar fuera
 * de la ventana. Puro (HMAC en memoria): no lee ni guarda nada.
 */
import { createHmac, timingSafeEqual } from 'node:crypto'

/** Cuánto puede diferir el timestamp del reloj del runner, para un lado o el otro. */
export const SIGNATURE_WINDOW_S = 5 * 60

export function signHook(secret: string, timestamp: string, body: Uint8Array | string): string {
  const mac = createHmac('sha256', secret).update(`${timestamp}.`).update(body)
  return `sha256=${mac.digest('hex')}`
}

/** Si la firma es la de `secret` y el timestamp cae en la ventana. Compara en tiempo constante. */
export function verifyHook(
  secret: string,
  timestamp: string | undefined,
  signature: string | undefined,
  body: Uint8Array,
  nowS: number,
): boolean {
  if (!timestamp || !signature || !/^\d{1,12}$/.test(timestamp)) return false
  if (Math.abs(nowS - Number(timestamp)) > SIGNATURE_WINDOW_S) return false
  const expected = Buffer.from(signHook(secret, timestamp, body))
  const given = Buffer.from(signature)
  return expected.length === given.length && timingSafeEqual(expected, given)
}
