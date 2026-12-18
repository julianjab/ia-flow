/**
 * `SlackProposalStore` sobre la base del runner (`activityStore.ts`): una tabla, una fila por
 * propuesta publicada en Slack. Sobrevive a un reinicio, así un clic de después encuentra lo
 * propuesto. `claim` es un `UPDATE … WHERE status = 'pending'`: dos clics a la vez, uno gana. Una
 * fila que quedó en `executing` (el runner se cayó mientras ejecutaba) NO se recupera a propósito:
 * no se sabe si llegó a escribir en GitHub, y reintentarla podría hacerlo dos veces. Queda así, y
 * la persona la pide de nuevo.
 */
import type { Database } from 'bun:sqlite'
import type {
  NewSlackProposal,
  SlackProposalRow,
  SlackProposalStatus,
  SlackProposalStore,
} from '../assistant/slack/SlackProposalStore.js'

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS slack_proposal (
    id              TEXT PRIMARY KEY,
    created_at      TEXT NOT NULL,
    expires_at      INTEGER NOT NULL,
    key_id          TEXT NOT NULL,
    channel         TEXT NOT NULL,
    thread_ts       TEXT,
    message_ts      TEXT,
    requester       TEXT NOT NULL,
    requester_login TEXT,
    ref             TEXT,
    kind            TEXT NOT NULL,
    payload_json    TEXT NOT NULL,
    payload_hash    TEXT NOT NULL,
    choices_json    TEXT NOT NULL,
    status          TEXT NOT NULL,
    decided_by      TEXT,
    decided_slack   TEXT,
    decided_at      TEXT,
    result          TEXT
  );
  CREATE INDEX IF NOT EXISTS slack_proposal_pending
    ON slack_proposal (status, expires_at);
  CREATE INDEX IF NOT EXISTS slack_proposal_message
    ON slack_proposal (channel, message_ts);`

interface Row {
  id: string
  created_at: string
  expires_at: number
  key_id: string
  channel: string
  thread_ts: string | null
  message_ts: string | null
  requester: string
  requester_login: string | null
  ref: string | null
  kind: string
  payload_json: string
  payload_hash: string
  choices_json: string
  status: SlackProposalStatus
  decided_by: string | null
  decided_slack: string | null
  decided_at: string | null
  result: string | null
}

const OPTIONAL = [
  'thread_ts',
  'message_ts',
  'requester_login',
  'ref',
  'decided_by',
  'decided_slack',
  'decided_at',
  'result',
] as const

function toProposal(row: Row): SlackProposalRow {
  const optional = Object.fromEntries(
    OPTIONAL.filter((key) => row[key] !== null).map((key) => [key, row[key]]),
  )
  return {
    id: row.id,
    created_at: row.created_at,
    expires_at: row.expires_at,
    key_id: row.key_id,
    channel: row.channel,
    requester: row.requester,
    kind: row.kind,
    payload_json: row.payload_json,
    payload_hash: row.payload_hash,
    choices: JSON.parse(row.choices_json) as string[],
    status: row.status,
    ...optional,
  }
}

export class SqliteSlackProposals implements SlackProposalStore {
  constructor(
    private readonly database: Database,
    private readonly now: () => Date = () => new Date(),
  ) {
    database.exec(SCHEMA)
  }

  add(row: NewSlackProposal): void {
    this.database
      .query(
        `INSERT INTO slack_proposal (id, created_at, expires_at, key_id, channel, thread_ts,
           requester, requester_login, ref, kind, payload_json, payload_hash, choices_json, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending')`,
      )
      .run(
        row.id,
        this.now().toISOString(),
        row.expires_at,
        row.key_id,
        row.channel,
        row.thread_ts ?? null,
        row.requester,
        row.requester_login ?? null,
        row.ref ?? null,
        row.kind,
        row.payload_json,
        row.payload_hash,
        JSON.stringify(row.choices),
      )
  }

  published(id: string, messageTs: string): void {
    this.database
      .query('UPDATE slack_proposal SET message_ts = ? WHERE id = ? AND message_ts IS NULL')
      .run(messageTs, id)
  }

  get(id: string): SlackProposalRow | undefined {
    const row = this.database
      .query<Row, [string]>('SELECT * FROM slack_proposal WHERE id = ?')
      .get(id)
    return row ? toProposal(row) : undefined
  }

  holdsMessage(channel: string, ts: string): boolean {
    return (
      this.database
        .query<{ n: number }, [string, string]>(
          'SELECT COUNT(*) AS n FROM slack_proposal WHERE channel = ? AND message_ts = ?',
        )
        .get(channel, ts)?.n !== 0
    )
  }

  claim(
    id: string,
    status: 'executing' | 'cancelled',
    by: { login: string; slack: string },
  ): boolean {
    const changed = this.database
      .query(
        `UPDATE slack_proposal SET status = ?, decided_by = ?, decided_slack = ?, decided_at = ?
         WHERE id = ? AND status = 'pending'`,
      )
      .run(status, by.login, by.slack, this.now().toISOString(), id)
    return changed.changes === 1
  }

  finish(id: string, status: 'done' | 'failed', result: string): void {
    this.database
      .query(
        `UPDATE slack_proposal SET status = ?, result = ? WHERE id = ? AND status = 'executing'`,
      )
      .run(status, result, id)
  }

  expire(id: string): void {
    this.database
      .query(`UPDATE slack_proposal SET status = 'expired' WHERE id = ? AND status = 'pending'`)
      .run(id)
  }

  pendingCount(filter: { requester?: string; channel?: string }, now: number): number {
    const where = ["status = 'pending'", 'expires_at > ?']
    const params: Array<string | number> = [now]
    if (filter.requester) {
      where.push('requester = ?')
      params.push(filter.requester)
    }
    if (filter.channel) {
      where.push('channel = ?')
      params.push(filter.channel)
    }
    const row = this.database
      .query<{ n: number }, Array<string | number>>(
        `SELECT COUNT(*) AS n FROM slack_proposal WHERE ${where.join(' AND ')}`,
      )
      .get(...params)
    return row?.n ?? 0
  }

  prune(cutoff: string): void {
    this.database
      .query(
        `DELETE FROM slack_proposal WHERE created_at < ?
           AND (status != 'pending' OR expires_at < ?)`,
      )
      .run(cutoff, Date.parse(cutoff))
  }
}
