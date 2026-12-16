/**
 * El mensaje que abrió un hilo de Slack, con los hechos que una config necesita para decidir si un
 * mensaje del hilo es para este runner: quién lo abrió (un bot, este runner) y si lo menciona. Lo
 * lee el ingreso para ponerlo en el `slack.message` (`root`), y `locateSlack` saca de su texto el
 * issue o el PR de la task.
 */
import type { SlackClient } from '@ia-flow/slack-api'
import type { SlackThreadRoot } from './slack.js'

/** Lo que hace falta de Slack para leer el raíz de un hilo. */
export type SlackRootReader = Pick<SlackClient, 'replies'>

/** El raíz de `channel`/`threadTs`, o `undefined` si el hilo no tiene mensajes. */
export async function readThreadRoot(
  slack: SlackRootReader,
  botUserId: string | undefined,
  channel: string,
  threadTs: string,
): Promise<SlackThreadRoot | undefined> {
  const [root] = await slack.replies({ channel, ts: threadTs }, 1)
  if (!root) return undefined
  const fromSelf = botUserId !== undefined && root.user === botUserId
  const text = root.text ?? ''
  return {
    text,
    fromBot: root.bot_id !== undefined || fromSelf,
    fromSelf,
    mentionsSelf: botUserId !== undefined && text.includes(`<@${botUserId}>`),
    ...(root.user ? { author: root.user } : {}),
  }
}

/** Cuánto vale un raíz leído: una conversación de review dura minutos, y el raíz casi no cambia. */
const TTL_MS = 10 * 60_000
/** Cuántos hilos recuerda: los más viejos salen primero. */
const MAX_THREADS = 500

/**
 * `readThreadRoot` con una cache por hilo: cada respuesta de una conversación no vuelve a pedir el
 * mismo raíz a Slack. Un error no se cachea.
 */
export class ThreadRoots {
  private readonly cache = new Map<
    string,
    { at: number; root: Promise<SlackThreadRoot | undefined> }
  >()

  constructor(
    private readonly slack: SlackRootReader,
    private readonly botUserId: string | undefined,
    private readonly now: () => number = Date.now,
  ) {}

  of(channel: string, threadTs: string): Promise<SlackThreadRoot | undefined> {
    const key = `${channel}:${threadTs}`
    const hit = this.cache.get(key)
    if (hit && this.now() - hit.at < TTL_MS) return hit.root
    const root = readThreadRoot(this.slack, this.botUserId, channel, threadTs)
    this.cache.delete(key)
    this.cache.set(key, { at: this.now(), root })
    root.catch(() => this.cache.delete(key))
    if (this.cache.size > MAX_THREADS) {
      const oldest = this.cache.keys().next().value
      if (oldest !== undefined) this.cache.delete(oldest)
    }
    return root
  }
}
