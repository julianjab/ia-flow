/**
 * La memoria de los agentes conversacionales del runner (`ConversationMemory` del engine, para los
 * agentes con `conversation: { by: slack.thread }`): de qué conversación es un `slack.message`,
 * quién la puede retomar, y una sola corrida a la vez escribiéndola. Dónde se guarda es el puerto
 * `AgentConversationStore` (el sqlite del runner, `storage/SqliteAgentConversations.ts`).
 *
 * La clave es el hilo: `threadKey` del evento (`canal:ts del raíz`). Quién la retoma:
 *
 *   - En un canal PRIVADO (DM, DM de grupo, canal privado; `isPrivate` del evento): sólo quien la
 *     abrió. La clave suma su id, así otra persona en el mismo hilo arranca una conversación
 *     aparte, sin ver la anterior. Lo mismo vale para lo que se inyecta mientras corre (`admits`).
 *   - En uno PÚBLICO: cualquiera que escriba en el hilo. La persona eligió hablar en público, así
 *     que la conversación es del hilo.
 *
 * Concurrencia: mientras una corrida tiene la conversación abierta, otra corrida de la misma clave
 * espera a que la suelte (en orden de llegada) y retoma lo que dejó guardado. Si espera más de
 * `waitMs` (una corrida colgada), arranca de cero y no guarda: nunca dos escribiendo la misma.
 */
import type {
  AgentConversationPolicy,
  ConversationLease,
  ConversationMemory,
  DomainEvent,
  KeptConversation,
} from '@ia-flow/agent-engine'
import { createLogger } from '@ia-flow/telemetry'

const DAY_MS = 86_400_000

/** Cuánto espera una corrida a que otra suelte la misma conversación. */
export const CONVERSATION_WAIT_MS = 15 * 60_000

/** Una conversación guardada, como la guarda el store. */
export interface AgentConversationRow {
  id: string
  agent: string
  thread_key: string
  opened_by: string
  is_private: boolean
  provider: string
  conversation: unknown
  turns: number
  expires_at: number
}

/** Dónde se guardan. `get` no devuelve una vencida (y la borra). */
export interface AgentConversationStore {
  get(id: string, now: number): AgentConversationRow | undefined
  save(row: AgentConversationRow, now: number): void
  delete(id: string): boolean
  /** Borra las vencidas; devuelve cuántas. */
  prune(now: number): number
}

/** Lo que importa de un `slack.message` para su conversación. */
interface SlackTurn {
  threadKey: string
  author: string
  text: string
  isPrivate: boolean
}

function slackTurn(event: DomainEvent<any>): SlackTurn | undefined {
  if (event.type !== 'slack.message') return undefined
  const payload = event.payload as Record<string, unknown> | undefined
  const threadKey = payload?.threadKey
  const author = payload?.author
  if (typeof threadKey !== 'string' || typeof author !== 'string') return undefined
  return {
    threadKey,
    author,
    text: typeof payload?.text === 'string' ? payload.text : '',
    // Sin el dato, privado: el error cierra.
    isPrivate: payload?.isPrivate !== false,
  }
}

/** El id de la conversación de `agent` para un turno: la del hilo, o la de quien escribe en el hilo
 *  si el canal es privado. */
export function conversationId(agent: string, turn: SlackTurn): string {
  const base = `${agent}|${turn.threadKey}`
  return turn.isPrivate ? `${base}|${turn.author}` : base
}

/** Lo que lee el modelo del mensaje nuevo: quién escribe y qué. */
export function turnMessage(turn: Pick<SlackTurn, 'author' | 'text'>): string {
  return `Mensaje de <@${turn.author}> en el hilo:\n${turn.text}`
}

/** Un candado por clave: quien lo pide espera a que lo suelten los anteriores, en orden. */
class KeyedLocks {
  private readonly tails = new Map<string, Promise<void>>()

  /** Espera el candado de `key` hasta `waitMs`. Devuelve cómo soltarlo y si lo consiguió. */
  async acquire(key: string, waitMs: number): Promise<{ acquired: boolean; release: () => void }> {
    const previous = this.tails.get(key) ?? Promise.resolve()
    let release!: () => void
    const mine = new Promise<void>((resolve) => {
      release = resolve
    })
    const tail = previous.then(() => mine)
    this.tails.set(key, tail)
    let timer: ReturnType<typeof setTimeout> | undefined
    const timedOut = new Promise<false>((resolve) => {
      timer = setTimeout(() => resolve(false), waitMs)
      timer.unref?.()
    })
    const acquired = await Promise.race([previous.then(() => true as const), timedOut])
    clearTimeout(timer)
    let released = false
    return {
      acquired,
      release: () => {
        if (released) return
        released = true
        release()
        if (this.tails.get(key) === tail) this.tails.delete(key)
      },
    }
  }
}

export interface AgentConversationsOptions {
  now?: () => number
  waitMs?: number
}

export class AgentConversations implements ConversationMemory {
  readonly log = createLogger('ia-flow-runner-v2.conversations')
  private readonly locks = new KeyedLocks()
  private readonly now: () => number
  private readonly waitMs: number

  constructor(
    private readonly store: AgentConversationStore,
    options: AgentConversationsOptions = {},
  ) {
    this.now = options.now ?? Date.now
    this.waitMs = options.waitMs ?? CONVERSATION_WAIT_MS
  }

  async open(request: {
    agentId: string
    policy: AgentConversationPolicy
    event: DomainEvent<any>
  }): Promise<ConversationLease | undefined> {
    if (request.policy.by !== 'slack.thread') return undefined
    const turn = slackTurn(request.event)
    if (!turn) return undefined
    const id = conversationId(request.agentId, turn)
    const lock = await this.locks.acquire(id, this.waitMs)
    if (!lock.acquired) {
      this.log.warn(
        `conversación ${id}: otra corrida la tiene hace más de ${Math.round(this.waitMs / 60_000)} min — esta arranca de cero y no guarda`,
        { 'ia.conversation.id': id },
      )
    }
    const row = lock.acquired ? this.store.get(id, this.now()) : undefined
    // Un privado de otra persona (no debería pasar: la clave ya la incluye) no se retoma.
    const stored =
      row && row.is_private === turn.isPrivate && (!row.is_private || row.opened_by === turn.author)
        ? { provider: row.provider, conversation: row.conversation, turns: row.turns }
        : undefined
    const store = this.store
    const now = this.now
    const ttlMs = request.policy.ttlDays * DAY_MS
    return {
      id,
      ...(stored ? { stored } : {}),
      message: turnMessage(turn),
      admits: (event) => {
        const other = slackTurn(event)
        if (!other || other.threadKey !== turn.threadKey) return false
        if (other.isPrivate !== turn.isPrivate) return false
        return !turn.isPrivate || other.author === turn.author
      },
      save: (provider: string, kept: KeptConversation) => {
        if (!lock.acquired) return
        store.save(
          {
            id,
            agent: request.agentId,
            thread_key: turn.threadKey,
            opened_by: row?.opened_by ?? turn.author,
            is_private: turn.isPrivate,
            provider,
            conversation: kept.conversation,
            turns: kept.turns,
            expires_at: now() + ttlMs,
          },
          now(),
        )
      },
      release: lock.release,
    }
  }

  /** Borra una conversación (por su id). */
  delete(id: string): boolean {
    return this.store.delete(id)
  }
}
