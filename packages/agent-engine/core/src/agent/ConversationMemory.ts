/**
 * La memoria de un agente entre ejecuciones (`AgentDefinitionProps.conversation`): un agente
 * conversacional retoma su conversación cuando llega el próximo evento de la misma conversación de
 * origen (un hilo de Slack), en vez de arrancar de cero en cada uno. El contrato es puro: de qué
 * conversación es un evento, quién la puede retomar, dónde se guarda y cuándo vence lo decide quien
 * implementa `ConversationMemory` (el runner, sobre su sqlite). La conversación en sí es opaca: la
 * arma y la achica el provider que la corrió (`Provider.keepConversation`).
 */
import type { DomainEvent } from '../events/DomainEvent.js'

/** De qué conversación de origen es un evento. Por ahora, el hilo de Slack: `channel` +
 *  `threadTs` (o el `ts` del mensaje raíz si no hay hilo). */
export type ConversationScope = 'slack.thread'

/** El opt-in de un agente: retomar su conversación por `by`, con sus topes. */
export interface AgentConversationPolicy {
  by: ConversationScope
  /** Días sin actividad tras los que la conversación vence: se borra y se arranca de cero. */
  ttlDays: number
  /** El tope de lo que se guarda, en tokens estimados: por encima se cortan los turnos más viejos
   *  y quedan los últimos. */
  maxTokens: number
  /** El tope de cada resultado de tool en lo guardado (caracteres). */
  maxToolResultChars: number
}

/** Los topes con los que un provider achica una conversación antes de guardarla. */
export interface ConversationLimits {
  maxTokens: number
  maxToolResultChars: number
}

/** Lo que se guarda de una conversación: la forma del provider, ya achicada, y cuántos turnos
 *  (mensajes) tiene. */
export interface KeptConversation {
  conversation: unknown
  turns: number
}

/** La conversación guardada que se retoma. */
export interface StoredAgentConversation {
  /** El provider que la armó: sólo ése sabe retomarla. */
  provider: string
  conversation: unknown
  turns: number
}

/**
 * Una conversación abierta para UNA corrida: la que se retoma (si hay y quien escribe la puede
 * retomar) y el lugar exclusivo para escribirla. Mientras la corrida la tiene, ninguna otra corrida
 * abre la misma: espera a que se suelte (`release`).
 */
export interface ConversationLease {
  /** El id de la conversación (para la traza). */
  readonly id: string
  /** Lo guardado, si se retoma. */
  readonly stored?: StoredAgentConversation
  /** Qué trae el evento nuevo, para leer: quién escribe y qué. Va al principio del turno
   *  retomado. */
  readonly message: string
  /** Si un evento que llega mientras corre es de esta misma conversación (y quien lo escribe la
   *  puede ver): sólo así se le inyecta al agente. */
  admits(event: DomainEvent<any>): boolean
  /** Guarda la conversación al terminar bien. */
  save(provider: string, kept: KeptConversation): void | Promise<void>
  /** Suelta el lugar: la próxima corrida de la conversación puede abrirla. */
  release(): void
}

/** El puerto: abre la conversación de un agente para un evento. `undefined` si el evento no es de
 *  ninguna conversación de `policy.by` (otro tipo de evento): el agente corre como siempre. */
export interface ConversationMemory {
  open(request: {
    agentId: string
    policy: AgentConversationPolicy
    event: DomainEvent<any>
  }): Promise<ConversationLease | undefined>
}

/** Lo que recibe el provider para seguir una conversación guardada (`ProviderRunContext.resume`). */
export interface ContinuedConversation {
  conversation: unknown
  message: string
  heading: string
}

/** Los defaults del opt-in. */
export const CONVERSATION_DEFAULTS = {
  ttlDays: 7,
  maxTokens: 40_000,
  maxToolResultChars: 2_000,
} as const satisfies Omit<AgentConversationPolicy, 'by'>

/** Cómo empieza el turno de una conversación retomada (lo lee el modelo). */
export const CONVERSATION_RESUME_HEADING = '[Nuevo turno de la conversación]'
