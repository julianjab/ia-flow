/**
 * Dónde esperan las propuestas publicadas en Slack hasta que alguien hace clic: lo que se ejecuta
 * sale de acá, no del mensaje ni del modelo. Una fila se ejecuta una sola vez (`claim`).
 */

export type SlackProposalStatus =
  | 'pending'
  | 'executing'
  | 'done'
  | 'failed'
  | 'cancelled'
  | 'expired'

export interface SlackProposalRow {
  /** 32 hex (128 bits aleatorios). */
  id: string
  created_at: string
  /** Vencimiento (epoch ms). */
  expires_at: number
  /** La clave con que se firmó (`ProposalSigner.keyId`): con otra, no verifica. */
  key_id: string
  channel: string
  /** El hilo donde se publicó, si fue en uno. */
  thread_ts?: string
  /** El mensaje con los botones: hasta publicarlo, no hay. */
  message_ts?: string
  /** El usuario de Slack que la pidió. */
  requester: string
  /** Su login de GitHub, si `slack.users` lo conoce. */
  requester_login?: string
  /** El proyecto o la tarea de donde sale, para el log. */
  ref?: string
  /** `action`, `move`, `labels`, `add_to_board` o `issue` (`proposalKind`). */
  kind: string
  /** La propuesta entera, ya validada, como JSON. */
  payload_json: string
  payload_hash: string
  /** Las opciones que acepta un clic (`confirm`, `cancel`, …). */
  choices: string[]
  status: SlackProposalStatus
  /** El login de GitHub de quien la decidió con su clic. */
  decided_by?: string
  /** Su usuario de Slack. */
  decided_slack?: string
  decided_at?: string
  /** Qué pasó al ejecutarla (o por qué no). */
  result?: string
}

export type NewSlackProposal = Omit<
  SlackProposalRow,
  'created_at' | 'status' | 'decided_by' | 'decided_slack' | 'decided_at' | 'result' | 'message_ts'
>

export interface SlackProposalStore {
  add(row: NewSlackProposal): void
  /** El mensaje donde quedó publicada. */
  published(id: string, messageTs: string): void
  get(id: string): SlackProposalRow | undefined
  /** Si el mensaje `channel`/`ts` es el de una propuesta (decidida o no). */
  holdsMessage(channel: string, ts: string): boolean
  /** `pending` → `status` (`executing` o `cancelled`) atómicamente, a nombre de quien hizo clic.
   *  `false` si ya no estaba pendiente: otro clic llegó antes. */
  claim(
    id: string,
    status: 'executing' | 'cancelled',
    by: { login: string; slack: string },
  ): boolean
  /** `executing` → `done`/`failed`, con lo que pasó. */
  finish(id: string, status: 'done' | 'failed', result: string): void
  /** `pending` → `expired`. */
  expire(id: string): void
  /** Cuántas pendientes sin vencer hay de `requester` (o en `channel`): el tope de publicadas. */
  pendingCount(filter: { requester?: string; channel?: string }, now: number): number
  /** Borra las decididas o vencidas antes de `cutoff` (ISO). */
  prune(cutoff: string): void
}
