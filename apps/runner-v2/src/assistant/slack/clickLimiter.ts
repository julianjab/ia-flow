/**
 * El tope de clics, en memoria: por persona y por botón, en una ventana de un minuto. Un clic de
 * más no se procesa ni se contesta (contestar cada uno sería amplificar el abuso). Puro, sin reloj
 * propio: `now` lo pasa quien llama.
 */

const WINDOW_MS = 60_000
const PER_USER = 20
const PER_VALUE = 5
const KEYS_LIMIT = 2_000

export class ClickLimiter {
  private readonly hits = new Map<string, number[]>()

  constructor(
    private readonly limits: { perUser: number; perValue: number } = {
      perUser: PER_USER,
      perValue: PER_VALUE,
    },
  ) {}

  /** Anota el clic y dice si entra en los topes. */
  allow(user: string, value: string, now: number): boolean {
    const byUser = this.count(`user:${user}`, now)
    const byValue = this.count(`value:${value.slice(0, 64)}`, now)
    return byUser <= this.limits.perUser && byValue <= this.limits.perValue
  }

  private count(key: string, now: number): number {
    const recent = (this.hits.get(key) ?? []).filter((at) => now - at < WINDOW_MS)
    recent.push(now)
    this.hits.delete(key)
    this.hits.set(key, recent)
    while (this.hits.size > KEYS_LIMIT) {
      const oldest = this.hits.keys().next().value
      if (oldest === undefined) break
      this.hits.delete(oldest)
    }
    return recent.length
  }
}
