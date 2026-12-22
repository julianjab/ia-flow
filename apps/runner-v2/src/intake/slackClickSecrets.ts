/**
 * Lo de un clic reciente que NO viaja en el `slack.action` —el evento se guarda en la base y se
 * muestra en la bandeja—, en memoria:
 *
 * - el `response_url`: un secreto de un solo uso (dura 30 min);
 * - el `value` de un botón del runner (`action_id` `ia-flow.*`): lleva el MAC de la propuesta.
 *
 * Quien decide el clic los pide por canal, `actionTs` y usuario, una sola vez cada uno. Un reinicio
 * los pierde, y está bien: el clic de un botón del runner sin su `value` no ejecuta nada, y para
 * contestar el camino preferido es `chat.postEphemeral`/`chat.update` con el bot token.
 */

const TTL_MS = 30 * 60_000
const LIMIT = 500
/** Cuántos clics recientes se recuerdan por persona: una ráfaga de una no desplaza los de las demás. */
const PER_USER = 10

export interface SlackClickRef {
  channel: string
  actionTs: string
  user: string
}

interface Secrets {
  responseUrl?: string
  value?: string
  at: number
}

export class SlackClickSecrets {
  private readonly clicks = new Map<string, Secrets>()

  constructor(private readonly now: () => number = Date.now) {}

  private key(click: SlackClickRef): string {
    return `${click.channel}:${click.actionTs}:${click.user}`
  }

  remember(click: SlackClickRef, secrets: { responseUrl?: string; value?: string }): void {
    if (!secrets.responseUrl && !secrets.value) return
    const own = [...this.clicks.keys()].filter((key) => key.endsWith(`:${click.user}`))
    for (const key of own.slice(0, Math.max(0, own.length - PER_USER + 1))) this.clicks.delete(key)
    this.clicks.set(this.key(click), { ...secrets, at: this.now() })
    while (this.clicks.size > LIMIT) {
      const oldest = this.clicks.keys().next().value
      if (oldest === undefined) break
      this.clicks.delete(oldest)
    }
  }

  private takeField(click: SlackClickRef, field: 'responseUrl' | 'value'): string | undefined {
    const key = this.key(click)
    const entry = this.clicks.get(key)
    if (!entry) return undefined
    const found = entry[field]
    delete entry[field]
    if (!entry.responseUrl && !entry.value) this.clicks.delete(key)
    if (this.now() - entry.at > TTL_MS) {
      this.clicks.delete(key)
      return undefined
    }
    return found
  }

  /** El `response_url` del clic, una sola vez. */
  take(click: SlackClickRef): string | undefined {
    return this.takeField(click, 'responseUrl')
  }

  /** El `value` de un botón del runner, una sola vez. */
  takeValue(click: SlackClickRef): string | undefined {
    return this.takeField(click, 'value')
  }
}
