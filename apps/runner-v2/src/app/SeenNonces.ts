/**
 * Los nonces de los pedidos de token ya atendidos (B7b): la respuesta de esa ruta es un token
 * vivo, así que el mismo pedido firmado no se atiende dos veces dentro de su ventana. En memoria,
 * acotada y sin timers: al anotar se descartan los que ya salieron de la ventana (un pedido con
 * ese timestamp no pasaría la ventana de todos modos) y, si igual se pasa del tope, los más viejos.
 *
 * Riesgo que queda: al reiniciarse el compartido se pierden; un pedido capturado podría repetirse
 * UNA vez dentro de su ventana.
 */

/** Cuántos nonces se recuerdan como mucho. */
const MAX_SEEN = 10_000

export class SeenNonces {
  /** `<instalación>:<nonce>` → el timestamp firmado (segundos). En orden de inserción. */
  private readonly seen = new Map<string, number>()

  constructor(
    private readonly windowSeconds: number,
    private readonly max = MAX_SEEN,
  ) {}

  /** `true` si es la primera vez (y lo anota); `false` si ya se vio. */
  claim(installationId: number, nonce: string, timestamp: number, nowSeconds: number): boolean {
    const key = `${installationId}:${nonce}`
    if (this.seen.has(key)) return false
    this.prune(nowSeconds)
    this.seen.set(key, timestamp)
    return true
  }

  get size(): number {
    return this.seen.size
  }

  private prune(nowSeconds: number): void {
    for (const [key, timestamp] of this.seen) {
      if (nowSeconds - timestamp > this.windowSeconds) this.seen.delete(key)
    }
    // Map conserva el orden de inserción: el primero es el más viejo.
    while (this.seen.size >= this.max) this.seen.delete(this.seen.keys().next().value as string)
  }
}
