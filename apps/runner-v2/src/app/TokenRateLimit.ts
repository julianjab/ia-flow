/**
 * Cuántos tokens puede pedir el runner propio de una instalación por ventana: una ventana deslizante
 * por instalación, en memoria y sin timers (se poda al consultar). `OwnRunners` la consulta sólo con
 * un pedido ya autenticado (firma, ventana y nonce buenos): si contara los inválidos, cualquiera sin
 * el secreto agotaría el cupo del runner legítimo. Un reinicio la vacía.
 */

/** Los pedidos de token por instalación y por minuto. Un runner sano pide uno cada ~55 min (el
 *  token dura 1 h y se renueva 5 min antes); esto sólo frena un bucle o un abuso. */
export const TOKEN_REQUESTS_PER_WINDOW = 20
export const TOKEN_WINDOW_MS = 60_000

export type RateDecision = { ok: true } | { ok: false; retryAfterSeconds: number }

export class TokenRateLimit {
  private readonly hits = new Map<number, number[]>()

  constructor(
    private readonly limit = TOKEN_REQUESTS_PER_WINDOW,
    private readonly windowMs = TOKEN_WINDOW_MS,
  ) {}

  /** Anota un pedido de `installationId` en `nowMs` si entra en el cupo; si no, cuánto esperar. */
  take(installationId: number, nowMs: number): RateDecision {
    const since = nowMs - this.windowMs
    const recent = (this.hits.get(installationId) ?? []).filter((at) => at > since)
    if (recent.length >= this.limit) {
      this.hits.set(installationId, recent)
      const oldest = recent[0] as number
      return {
        ok: false,
        retryAfterSeconds: Math.max(1, Math.ceil((oldest + this.windowMs - nowMs) / 1000)),
      }
    }
    recent.push(nowMs)
    this.hits.set(installationId, recent)
    return { ok: true }
  }
}
