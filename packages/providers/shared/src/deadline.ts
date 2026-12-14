/**
 * El límite de tiempo de una corrida, visto por el agente: la hora de corte (para el brief inicial)
 * y un aviso cuando falta poco (para el resultado de la tool que esté usando). La hora es la del
 * corte real: quien corta (`ClaudeCliProvider.race`) arma su timer con `remainingMs()`.
 */
export interface RunDeadlineOptions {
  /** Cuánto dura la corrida desde que se crea el deadline. */
  minutes: number
  /** El reloj (tests). Default `Date.now`. */
  now?: () => number
}

const MINUTE_MS = 60_000

/** Los umbrales de aviso, del más lejano al más cercano: a ≤15 min (o el 25 % del total, si es
 *  menos) y a ≤5 min (o el 10 %). Escalados: una corrida de 4 min avisa a 1 min y a 24 s. */
const THRESHOLDS = [
  { maxMs: 15 * MINUTE_MS, share: 0.25 },
  { maxMs: 5 * MINUTE_MS, share: 0.1 },
] as const

export class RunDeadline {
  readonly minutes: number
  /** La hora de corte, en ms desde epoch. */
  readonly at: number
  private readonly now: () => number
  /** Cuántos umbrales ya se avisaron (el índice del próximo en `THRESHOLDS`). */
  private warned = 0

  constructor({ minutes, now = Date.now }: RunDeadlineOptions) {
    this.minutes = minutes
    this.now = now
    this.at = now() + minutes * MINUTE_MS
  }

  /** Cuánto falta para el corte (0 si ya pasó). */
  remainingMs(now = this.now()): number {
    return Math.max(0, this.at - now)
  }

  /** Lo que el agente lee al arrancar: el límite y la hora de corte en UTC. */
  brief(): string {
    return [
      `Esta corrida tiene un límite de **${this.minutes} min**: se corta a las ${clock(this.at)} UTC (\`${iso(this.at)}\`).`,
      'Cuando falte poco, el resultado de cada tool que uses te lo va a recordar. Dejá el trabajo pusheado y cerrá el turno antes del corte.',
      'La hora actual: `date -u`.',
    ].join(' ')
  }

  /**
   * El aviso de que falta poco, UNA vez por umbral. Si al llamarlo ya se cruzaron los dos (un hook
   * que llega tarde, un timeout corto), sale un solo aviso. Vencido el plazo, nada: ya se corta.
   */
  warning(now = this.now()): string | undefined {
    const remaining = this.at - now
    if (remaining <= 0) return undefined
    const total = this.minutes * MINUTE_MS
    let crossed = this.warned
    while (crossed < THRESHOLDS.length && remaining <= limitOf(crossed, total)) crossed++
    if (crossed === this.warned) return undefined
    this.warned = crossed
    const left = Math.ceil(remaining / MINUTE_MS)
    return `[ia-flow: te quedan ~${left} min (corte a las ${clock(this.at)} UTC)] Dejá el trabajo pusheado y cerrá el turno antes del corte.`
  }
}

function limitOf(index: number, total: number): number {
  const threshold = THRESHOLDS[index]
  return threshold ? Math.min(threshold.maxMs, threshold.share * total) : 0
}

function iso(ms: number): string {
  return new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z')
}

/** `HH:MM` en UTC: el agente no conoce la zona del host. */
function clock(ms: number): string {
  return new Date(ms).toISOString().slice(11, 16)
}
