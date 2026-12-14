/**
 * El tope de pedidos de Slack que abre cada agente (`open_slack_request`), sobre la base de la
 * actividad del runner: una fila por día, canal y agente con cuántos abrió. Sobrevive a un
 * reinicio. Los días viejos se borran al tomar un lugar, sin barridos aparte.
 */
import type { Database } from 'bun:sqlite'
import type { SlackRequestQuota } from '@ia-flow/slack-tools'

const SCHEMA = `CREATE TABLE IF NOT EXISTS slack_request_quota (
    day     TEXT NOT NULL,
    channel TEXT NOT NULL,
    agent   TEXT NOT NULL,
    count   INTEGER NOT NULL,
    PRIMARY KEY (day, channel, agent)
  )`

export class SqliteRequestQuota implements SlackRequestQuota {
  constructor(private readonly database: Database) {
    database.exec(SCHEMA)
  }

  take(key: { day: string; channel: string; agent: string }, limit: number): boolean {
    return this.database.transaction(() => {
      this.database.query('DELETE FROM slack_request_quota WHERE day < ?').run(key.day)
      const row = this.database
        .query<{ count: number }, [string, string, string]>(
          'SELECT count FROM slack_request_quota WHERE day = ? AND channel = ? AND agent = ?',
        )
        .get(key.day, key.channel, key.agent)
      if ((row?.count ?? 0) >= limit) return false
      this.database
        .query(
          `INSERT INTO slack_request_quota (day, channel, agent, count) VALUES (?, ?, ?, 1)
           ON CONFLICT (day, channel, agent) DO UPDATE SET count = count + 1`,
        )
        .run(key.day, key.channel, key.agent)
      return true
    })()
  }
}
