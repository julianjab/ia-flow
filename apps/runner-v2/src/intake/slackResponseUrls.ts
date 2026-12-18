/**
 * Los `response_url` de los clics recientes, en memoria: un secreto de un solo uso (dura 30 min) que
 * NO viaja en el `slack.action` —el evento se guarda en la base y se muestra en la bandeja—. Quien
 * contesta el clic lo pide por canal y `actionTs`; un reinicio los pierde, y está bien: el camino
 * preferido es `chat.postEphemeral`/`chat.update` con el bot token.
 */

const TTL_MS = 30 * 60_000
const LIMIT = 500

export class SlackResponseUrls {
  private readonly urls = new Map<string, { url: string; at: number }>()

  constructor(private readonly now: () => number = Date.now) {}

  private key(channel: string, actionTs: string, user: string): string {
    return `${channel}:${actionTs}:${user}`
  }

  remember(click: { channel: string; actionTs: string; user: string }, url: string): void {
    this.urls.set(this.key(click.channel, click.actionTs, click.user), { url, at: this.now() })
    while (this.urls.size > LIMIT) {
      const oldest = this.urls.keys().next().value
      if (oldest === undefined) break
      this.urls.delete(oldest)
    }
  }

  /** El `response_url` del clic, una sola vez: después de leerlo se olvida. */
  take(click: { channel: string; actionTs: string; user: string }): string | undefined {
    const key = this.key(click.channel, click.actionTs, click.user)
    const entry = this.urls.get(key)
    this.urls.delete(key)
    if (!entry || this.now() - entry.at > TTL_MS) return undefined
    return entry.url
  }
}
