/**
 * Cuántas delegaciones corren a la vez: en todo el runner, por quien llama (su ejecución), por
 * persona y por canal de Slack. No hace cola: una de más se rechaza en el acto (el agente que llama lo lee y espera o
 * sigue sin ella). Esperar un lugar desde adentro de un turno que ya ocupa uno sería un deadlock.
 */

export interface DelegateLimitsOptions {
  global: number
  perPerson: number
  perChannel: number
}

export class DelegateLimits {
  private readonly running = new Map<string, number>()

  constructor(
    private readonly options: DelegateLimitsOptions = { global: 4, perPerson: 2, perChannel: 3 },
  ) {}

  private count(key: string): number {
    return this.running.get(key) ?? 0
  }

  /** Toma un lugar para `caller` (con su tope), `person` y `channel`; devuelve cómo soltarlo, o
   *  por qué no. */
  acquire(
    caller: string,
    maxForCaller: number,
    person: string,
    channel?: string,
  ): (() => void) | string {
    const keys = [
      'global',
      `caller:${caller}`,
      `person:${person}`,
      ...(channel ? [`channel:${channel}`] : []),
    ]
    if (this.count('global') >= this.options.global) {
      return `ya hay ${this.options.global} delegaciones corriendo en el runner: probá en un rato`
    }
    if (this.count(`caller:${caller}`) >= maxForCaller) {
      return `ya tenés ${maxForCaller} delegaciones en curso: esperá a que termine una`
    }
    if (this.count(`person:${person}`) >= this.options.perPerson) {
      return `${person} ya tiene ${this.options.perPerson} delegaciones en curso: esperá a que termine una`
    }
    if (channel && this.count(`channel:${channel}`) >= this.options.perChannel) {
      return `ya hay ${this.options.perChannel} delegaciones en curso en este canal: esperá a que termine una`
    }
    for (const key of keys) this.running.set(key, this.count(key) + 1)
    let released = false
    return () => {
      if (released) return
      released = true
      for (const key of keys) {
        const left = this.count(key) - 1
        if (left > 0) this.running.set(key, left)
        else this.running.delete(key)
      }
    }
  }
}
