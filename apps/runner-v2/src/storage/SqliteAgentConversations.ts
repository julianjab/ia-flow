/**
 * `AgentConversationStore` sobre la base del runner (`activityStore.ts`): una tabla, una fila por
 * conversación de un agente con `conversation:` (`engine/agentConversations.ts`). Sobrevive a un
 * reinicio. Cada guardado pisa la fila entera (es la conversación ya achicada por el provider) y
 * corre el vencimiento; una vencida no se devuelve y la borra la poda.
 */
import type { Database } from 'bun:sqlite'
import type { AgentConversationRow, AgentConversationStore } from '../engine/agentConversations.js'

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS agent_conversation (
    id                TEXT PRIMARY KEY,
    agent             TEXT NOT NULL,
    thread_key        TEXT NOT NULL,
    opened_by         TEXT NOT NULL,
    is_private        INTEGER NOT NULL,
    provider          TEXT NOT NULL,
    conversation_json TEXT NOT NULL,
    turns             INTEGER NOT NULL,
    created_at        TEXT NOT NULL,
    updated_at        TEXT NOT NULL,
    expires_at        INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS agent_conversation_expires
    ON agent_conversation (expires_at);`

interface Row {
  id: string
  agent: string
  thread_key: string
  opened_by: string
  is_private: number
  provider: string
  conversation_json: string
  turns: number
  expires_at: number
}

export class SqliteAgentConversations implements AgentConversationStore {
  constructor(private readonly database: Database) {
    database.exec(SCHEMA)
  }

  get(id: string, now: number): AgentConversationRow | undefined {
    const row = this.database
      .query<Row, [string]>('SELECT * FROM agent_conversation WHERE id = ?')
      .get(id)
    if (!row) return undefined
    if (row.expires_at <= now) {
      this.delete(id)
      return undefined
    }
    return {
      id: row.id,
      agent: row.agent,
      thread_key: row.thread_key,
      opened_by: row.opened_by,
      is_private: row.is_private === 1,
      provider: row.provider,
      conversation: JSON.parse(row.conversation_json) as unknown,
      turns: row.turns,
      expires_at: row.expires_at,
    }
  }

  save(row: AgentConversationRow, now: number): void {
    const at = new Date(now).toISOString()
    this.database
      .query(
        `INSERT INTO agent_conversation (id, agent, thread_key, opened_by, is_private, provider,
           conversation_json, turns, created_at, updated_at, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (id) DO UPDATE SET provider = excluded.provider,
           conversation_json = excluded.conversation_json, turns = excluded.turns,
           updated_at = excluded.updated_at, expires_at = excluded.expires_at`,
      )
      .run(
        row.id,
        row.agent,
        row.thread_key,
        row.opened_by,
        row.is_private ? 1 : 0,
        row.provider,
        JSON.stringify(row.conversation),
        row.turns,
        at,
        at,
        row.expires_at,
      )
  }

  delete(id: string): boolean {
    return this.database.query('DELETE FROM agent_conversation WHERE id = ?').run(id).changes > 0
  }

  prune(now: number): number {
    return this.database.query('DELETE FROM agent_conversation WHERE expires_at <= ?').run(now)
      .changes
  }
}
