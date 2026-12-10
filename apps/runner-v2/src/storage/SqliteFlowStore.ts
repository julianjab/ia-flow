/**
 * `FlowStore` sobre la misma base que la actividad del runner (`activityStore.ts`): una fila por
 * flujo, con el flujo entero como JSON. La web lo edita completo y lo manda completo, así que no
 * hay nada que consultar por columna.
 */
import type { Database } from 'bun:sqlite'
import { type Flow, type FlowInput, FlowInputSchema } from '@ia-flow/shared'
import type { FlowStore } from '../flows/FlowStore.js'

const SCHEMA = `CREATE TABLE IF NOT EXISTS flow (
    id         TEXT PRIMARY KEY,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    body_json  TEXT NOT NULL
  )`

interface Row {
  id: string
  created_at: string
  updated_at: string
  body_json: string
}

function flow(row: Row): Flow {
  // Lo guardado ya pasó por el schema; parsearlo de nuevo deja afuera una fila escrita a mano.
  const body = FlowInputSchema.parse(JSON.parse(row.body_json))
  return { ...body, id: row.id, created_at: row.created_at, updated_at: row.updated_at }
}

export class SqliteFlowStore implements FlowStore {
  constructor(
    private readonly database: Database,
    private readonly now: () => Date = () => new Date(),
  ) {
    database.exec(SCHEMA)
  }

  list(): Flow[] {
    return this.database
      .query<Row, []>('SELECT * FROM flow ORDER BY created_at, id')
      .all()
      .map(flow)
  }

  get(id: string): Flow | undefined {
    const row = this.database.query<Row, [string]>('SELECT * FROM flow WHERE id = ?').get(id)
    return row ? flow(row) : undefined
  }

  create(input: FlowInput): Flow {
    const id = globalThis.crypto.randomUUID()
    const at = this.now().toISOString()
    this.database
      .query('INSERT INTO flow (id, created_at, updated_at, body_json) VALUES (?, ?, ?, ?)')
      .run(id, at, at, JSON.stringify(input))
    return this.get(id) as Flow
  }

  update(id: string, input: FlowInput): Flow | undefined {
    const result = this.database
      .query('UPDATE flow SET updated_at = ?, body_json = ? WHERE id = ?')
      .run(this.now().toISOString(), JSON.stringify(input), id)
    return result.changes ? this.get(id) : undefined
  }

  remove(id: string): boolean {
    return this.database.query('DELETE FROM flow WHERE id = ?').run(id).changes > 0
  }
}
