/**
 * `SchemaVersions` sobre la base del runner: una fila por versión del esquema inferido de cada tipo
 * de evento, con sus campos (y los valores vistos) como JSON. Las versiones no se borran: son la
 * historia de cómo cambió lo que manda una fuente.
 */
import type { Database } from 'bun:sqlite'
import { type EventSchemaVersion, EventSchemaVersionSchema } from '@ia-flow/shared'
import type { SchemaVersions } from '../events/schemaVersions.js'

const SCHEMA = `CREATE TABLE IF NOT EXISTS event_schema_version (
    type      TEXT NOT NULL,
    version   INTEGER NOT NULL,
    since     TEXT NOT NULL,
    body_json TEXT NOT NULL,
    PRIMARY KEY (type, version)
  )`

interface Row {
  body_json: string
}

const version = (row: Row): EventSchemaVersion =>
  EventSchemaVersionSchema.parse(JSON.parse(row.body_json))

export class SqliteSchemaVersions implements SchemaVersions {
  constructor(private readonly database: Database) {
    database.exec(SCHEMA)
  }

  latest(type: string): EventSchemaVersion | undefined {
    const row = this.database
      .query<Row, [string]>(
        'SELECT body_json FROM event_schema_version WHERE type = ? ORDER BY version DESC LIMIT 1',
      )
      .get(type)
    return row ? version(row) : undefined
  }

  append(type: string, next: EventSchemaVersion): void {
    this.database
      .query(
        'INSERT OR IGNORE INTO event_schema_version (type, version, since, body_json) VALUES (?, ?, ?, ?)',
      )
      .run(type, next.version, next.since, JSON.stringify(next))
  }
}
