/**
 * `EventSamples` sobre la base del runner (`runner.sqlite`, `app_event_samples`): los últimos
 * payloads de cada evento de task por instalación. Se poda al escribir, en la misma transacción.
 */
import type { Database } from 'bun:sqlite'
import { type EventSamples, SAMPLES_PER_TYPE, type StoredSample } from '../app/EventSamples.js'

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS app_event_samples (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    installation_id INTEGER NOT NULL,
    type            TEXT NOT NULL,
    recorded_at     TEXT NOT NULL,
    payload_json    TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS app_event_samples_by_type
    ON app_event_samples (installation_id, type, id)`

interface Row {
  type: string
  recorded_at: string
  payload_json: string
}

export class SqliteEventSamples implements EventSamples {
  constructor(
    private readonly database: Database,
    private readonly keep = SAMPLES_PER_TYPE,
  ) {
    database.exec(SCHEMA)
  }

  record(installationId: number, sample: StoredSample): void {
    this.database.transaction(() => {
      this.database
        .query(
          'INSERT INTO app_event_samples (installation_id, type, recorded_at, payload_json) VALUES (?, ?, ?, ?)',
        )
        .run(installationId, sample.type, sample.recordedAt, JSON.stringify(sample.payload))
      this.database
        .query(
          `DELETE FROM app_event_samples WHERE installation_id = ?1 AND type = ?2 AND id NOT IN (
             SELECT id FROM app_event_samples WHERE installation_id = ?1 AND type = ?2
             ORDER BY id DESC LIMIT ?3)`,
        )
        .run(installationId, sample.type, this.keep)
    })()
  }

  list(installationId: number, type: string): StoredSample[] {
    return this.database
      .query<Row, [number, string]>(
        'SELECT type, recorded_at, payload_json FROM app_event_samples WHERE installation_id = ? AND type = ? ORDER BY id DESC',
      )
      .all(installationId, type)
      .map((row) => ({
        type: row.type,
        recordedAt: row.recorded_at,
        payload: JSON.parse(row.payload_json) as Record<string, unknown>,
      }))
  }

  counts(installationId: number): Record<string, number> {
    const rows = this.database
      .query<{ type: string; n: number }, [number]>(
        'SELECT type, COUNT(*) AS n FROM app_event_samples WHERE installation_id = ? GROUP BY type',
      )
      .all(installationId)
    return Object.fromEntries(rows.map((row) => [row.type, row.n]))
  }
}
