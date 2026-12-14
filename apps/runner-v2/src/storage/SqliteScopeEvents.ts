/**
 * `ScopeEvents` sobre la base del runner (`runner.sqlite`, `event_log`): los eventos guardados de
 * la fuente de un ámbito (`project_id`), con su payload si se guardó (por default, los derivados:
 * los de task). Sólo lee; el journal que los escribe es el de la actividad (`activityStore.ts`).
 */
import type { Database } from 'bun:sqlite'
import { SqliteActivityReader, type StoredEvent } from '@ia-flow/agent-engine-datasource-sqlite'
import type { ScopeEvents } from '../app/scopeReplay.js'

interface Row {
  id: string
}

export class SqliteScopeEvents implements ScopeEvents {
  private readonly reader: SqliteActivityReader

  constructor(private readonly database: Database) {
    // Crea `event_log` si la base todavía no la tiene (las migraciones del journal).
    this.reader = new SqliteActivityReader(database)
  }

  stored(
    sourceId: string,
    opts: { since: string; limit: number },
  ): { events: StoredEvent[]; withoutPayload: number } {
    const rows = this.database
      .query<Row, [string, string, number]>(
        `SELECT id FROM event_log WHERE project_id = ? AND occurred_at >= ?
         ORDER BY occurred_at DESC, recorded_at DESC LIMIT ?`,
      )
      .all(sourceId, opts.since, opts.limit)
    const events: StoredEvent[] = []
    let withoutPayload = 0
    for (const { id } of rows) {
      const stored = this.reader.event(id)
      if (stored?.payload === undefined) withoutPayload++
      else events.push(stored)
    }
    return { events, withoutPayload }
  }
}
