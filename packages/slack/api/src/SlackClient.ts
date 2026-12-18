import type { SlackMessageRef } from './permalink.js'

/**
 * La Web API de Slack con un bot token (`xoxb-…`), sin SDK. Scopes: `chat:write` para
 * publicar (también la pestaña Home, `views.publish`); `reactions:write` para reaccionar; `channels:history`/`groups:history` para leer;
 * `users:read` para los nombres.
 * Todo lo que Slack contesta con `ok: false` tira con su `error`.
 */
export interface SlackClientOptions {
  /** El token, o de dónde pedirlo en cada llamada (ej. `process.env.SLACK_BOT_TOKEN`). */
  token: string | (() => string | undefined)
  /** Default: `https://slack.com/api`. */
  baseUrl?: string
  fetchImpl?: typeof fetch
}

export interface SlackMessage {
  ts: string
  text?: string
  user?: string
  bot_id?: string
  thread_ts?: string
  reply_count?: number
  subtype?: string
}

interface SlackResponse {
  ok: boolean
  error?: string
}

export class SlackClient {
  private readonly names = new Map<string, string>()
  private botId?: string
  private team?: string

  constructor(private readonly options: SlackClientOptions) {}

  /** Si hay token: sin él, quien use el cliente puede apagarse en vez de fallar. */
  get enabled(): boolean {
    return Boolean(this.token())
  }

  /** Publica en un canal, o dentro de un hilo con `threadTs`. Con `blocks` (Block Kit), `text` es
   *  el resumen que se ve en la notificación. */
  async postMessage(input: {
    channel: string
    text: string
    threadTs?: string
    blocks?: unknown[]
  }): Promise<{ channel: string; ts: string }> {
    const { channel, ts } = await this.call<{ channel: string; ts: string }>(
      'chat.postMessage',
      {
        channel: input.channel,
        text: input.text,
        ...(input.threadTs ? { thread_ts: input.threadTs } : {}),
        ...(input.blocks?.length ? { blocks: input.blocks } : {}),
      },
      'POST',
    )
    return { channel, ts }
  }

  /** Reemplaza un mensaje del bot (`chat.update`): sin `blocks`, le saca los que tenía (los botones). */
  async updateMessage(input: {
    channel: string
    ts: string
    text: string
    blocks?: unknown[]
  }): Promise<void> {
    await this.call(
      'chat.update',
      { channel: input.channel, ts: input.ts, text: input.text, blocks: input.blocks ?? [] },
      'POST',
    )
  }

  /** Un mensaje que sólo ve `user` (`chat.postEphemeral`), en el canal o el hilo. */
  async postEphemeral(input: {
    channel: string
    user: string
    text: string
    threadTs?: string
  }): Promise<void> {
    await this.call(
      'chat.postEphemeral',
      {
        channel: input.channel,
        user: input.user,
        text: input.text,
        ...(input.threadTs ? { thread_ts: input.threadTs } : {}),
      },
      'POST',
    )
  }

  /** Publica la pestaña Home de la app para `userId`: reemplaza la vista entera con `blocks`
   *  (Block Kit, hasta 100). La app tiene que tener la pestaña Home habilitada. */
  async publishHome(input: { userId: string; blocks: unknown[] }): Promise<void> {
    await this.call(
      'views.publish',
      { user_id: input.userId, view: { type: 'home', blocks: input.blocks } },
      'POST',
    )
  }

  /** El estado de la app en un hilo (`assistant.threads.setStatus`): lo que Slack muestra debajo
   *  del nombre mientras trabaja («Codi is working…», o `status`), con `loadingMessages` rotando.
   *  `status: ''` lo saca; Slack también lo saca solo cuando la app publica en el hilo. Pide
   *  `assistant:write`. */
  async setThreadStatus(input: {
    channel: string
    threadTs: string
    status: string
    loadingMessages?: string[]
  }): Promise<void> {
    await this.call(
      'assistant.threads.setStatus',
      {
        channel_id: input.channel,
        thread_ts: input.threadTs,
        status: input.status,
        ...(input.loadingMessages?.length ? { loading_messages: input.loadingMessages } : {}),
      },
      'POST',
    )
  }

  /** Le pone la reacción `name` (sin `:`, ej. `eyes`) a un mensaje. Si ya la tenía, no es error. */
  async addReaction(input: { channel: string; ts: string; name: string }): Promise<void> {
    await this.react('reactions.add', input, 'already_reacted')
  }

  /** Le saca la reacción `name` a un mensaje. Si no la tenía, no es error. */
  async removeReaction(input: { channel: string; ts: string; name: string }): Promise<void> {
    await this.react('reactions.remove', input, 'no_reaction')
  }

  private async react(
    method: string,
    { channel, ts, name }: { channel: string; ts: string; name: string },
    harmless: string,
  ): Promise<void> {
    try {
      await this.call(method, { channel, timestamp: ts, name }, 'POST')
    } catch (err) {
      if (!(err instanceof Error && err.message.endsWith(`: ${harmless}`))) throw err
    }
  }

  /** El link público de un mensaje: lo que un humano abre, y lo que se guarda como "el hilo". */
  async permalink(channel: string, ts: string): Promise<string> {
    const { permalink } = await this.call<{ permalink: string }>('chat.getPermalink', {
      channel,
      message_ts: ts,
    })
    return permalink
  }

  /** El mensaje raíz del hilo y sus respuestas, en orden. */
  async replies(ref: Pick<SlackMessageRef, 'channel'> & { ts: string }, limit = 200) {
    const { messages } = await this.call<{ messages: SlackMessage[] }>('conversations.replies', {
      channel: ref.channel,
      ts: ref.ts,
      limit,
    })
    return messages
  }

  /** Los últimos mensajes de un canal, del más nuevo al más viejo. */
  async history(channel: string, limit = 50) {
    const { messages } = await this.call<{ messages: SlackMessage[] }>('conversations.history', {
      channel,
      limit,
    })
    return messages
  }

  /**
   * Si un canal es privado (DM, DM de grupo o canal privado), por `conversations.info`. Pide
   * `channels:read`/`groups:read`/`im:read`/`mpim:read` según el canal; sin el scope, tira.
   */
  async channelIsPrivate(channel: string): Promise<boolean> {
    const { channel: info } = await this.call<{
      channel: { is_private?: boolean; is_im?: boolean; is_mpim?: boolean }
    }>('conversations.info', { channel })
    return info.is_private === true || info.is_im === true || info.is_mpim === true
  }

  /** El nombre visible de un usuario (cacheado). Si no se puede resolver, su id. */
  async userName(userId: string): Promise<string> {
    const cached = this.names.get(userId)
    if (cached) return cached
    try {
      const { user } = await this.call<{
        user: { name?: string; real_name?: string; profile?: { display_name?: string } }
      }>('users.info', { user: userId })
      const name = user.profile?.display_name || user.real_name || user.name || userId
      this.names.set(userId, name)
      return name
    } catch {
      return userId
    }
  }

  /** El id de Slack del bot (`U…`, de `auth.test`), para reconocer sus propios mensajes. Se pide una
   *  sola vez. */
  async botUserId(): Promise<string> {
    if (this.botId) return this.botId
    await this.identify()
    return this.botId as string
  }

  /** El workspace del bot (`T…`, de `auth.test`): para reconocer a alguien de otro workspace (un
   *  canal compartido de Slack Connect). Se pide una sola vez. */
  async teamId(): Promise<string> {
    if (this.team) return this.team
    await this.identify()
    return this.team as string
  }

  private async identify(): Promise<void> {
    const { user_id, team_id } = await this.call<{ user_id: string; team_id: string }>(
      'auth.test',
      {},
      'POST',
    )
    this.botId = user_id
    this.team = team_id
  }

  private token(): string | undefined {
    const { token } = this.options
    return typeof token === 'function' ? token() : token
  }

  private async call<T>(
    method: string,
    params: Record<string, unknown>,
    http: 'GET' | 'POST' = 'GET',
  ): Promise<T> {
    const token = this.token()
    if (!token) throw new Error('Slack: falta el bot token (SLACK_BOT_TOKEN)')
    const url = `${this.options.baseUrl ?? 'https://slack.com/api'}/${method}`
    const fetchImpl = this.options.fetchImpl ?? fetch
    const headers = { Authorization: `Bearer ${token}` }
    const response =
      http === 'GET'
        ? await fetchImpl(`${url}?${query(params)}`, { headers })
        : await fetchImpl(url, {
            method: 'POST',
            headers: { ...headers, 'Content-Type': 'application/json; charset=utf-8' },
            body: JSON.stringify(params),
          })
    if (!response.ok) throw new Error(`Slack ${method}: HTTP ${response.status}`)
    const body = (await response.json()) as SlackResponse & T
    if (!body.ok) throw new Error(`Slack ${method}: ${body.error ?? 'error desconocido'}`)
    return body
  }
}

function query(params: Record<string, unknown>): string {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null) search.set(key, String(value))
  }
  return search.toString()
}
