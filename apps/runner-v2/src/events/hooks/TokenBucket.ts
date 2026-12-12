/**
 * El límite de tasa de cada fuente de webhook: un balde de `capacity` fichas que se recarga a
 * `perSecond`. Sin timers: al llegar cada entrega se suma lo que se recargó desde la anterior
 * (por diferencia de tiempo). Vive en memoria; un reinicio arranca con los baldes llenos.
 */
export interface TokenBucketOptions {
  capacity: number
  perSecond: number
  now?: () => number
}

export class TokenBucket {
  private readonly buckets = new Map<string, { tokens: number; at: number }>()
  private readonly now: () => number

  constructor(private readonly options: TokenBucketOptions) {
    this.now = options.now ?? Date.now
  }

  /** Si `key` tiene una ficha (y la gasta); si no, en cuántos segundos tendrá una. */
  take(key: string): { allowed: true } | { allowed: false; retryAfterS: number } {
    const { capacity, perSecond } = this.options
    const now = this.now()
    const last = this.buckets.get(key) ?? { tokens: capacity, at: now }
    const tokens = Math.min(capacity, last.tokens + ((now - last.at) / 1000) * perSecond)
    if (tokens < 1) {
      this.buckets.set(key, { tokens, at: now })
      return { allowed: false, retryAfterS: Math.ceil((1 - tokens) / perSecond) }
    }
    this.buckets.set(key, { tokens: tokens - 1, at: now })
    return { allowed: true }
  }
}
