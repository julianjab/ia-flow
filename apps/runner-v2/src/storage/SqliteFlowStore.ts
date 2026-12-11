/**
 * `FlowStore` sobre la misma base que la actividad del runner (`activityStore.ts`): una fila por
 * flujo, con el flujo entero como JSON. La web lo edita completo y lo manda completo, así que no
 * hay nada que consultar por columna.
 *
 * Cada flujo es de un ámbito (`scope`): `runner` los del propio runner, `installation:<id>` los de
 * una instalación de la GitHub App. Una instancia ve y toca sólo los de su ámbito.
 */
import type { Database } from 'bun:sqlite'
import { type Flow, type FlowInput, FlowInputSchema } from '@ia-flow/shared'
import type { FlowStore } from '../flows/FlowStore.js'

const SCHEMA = `CREATE TABLE IF NOT EXISTS flow (
    id         TEXT PRIMARY KEY,
    scope      TEXT NOT NULL DEFAULT 'runner',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    body_json  TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS flow_scope ON flow (scope, created_at)`

export const RUNNER_SCOPE = 'runner'

interface Row {
  id: string
  created_at: string
  updated_at: string
  body_json: string
}

/** Un flujo guardado antes de las tarjetas (con `agents` y `pr_rules`) vuelve sin tarjetas: la
 *  web lo abre vacío y se vuelve a sembrar desde su plantilla. */
const EMPTY_BOARD = { cards: [], agents: [], manual: [] }

function flow(row: Row): Flow {
  // Lo guardado ya pasó por el schema; parsearlo de nuevo deja afuera una fila escrita a mano.
  const body = FlowInputSchema.parse({ board: EMPTY_BOARD, ...JSON.parse(row.body_json) })
  return { ...body, id: row.id, created_at: row.created_at, updated_at: row.updated_at }
}

export class SqliteFlowStore implements FlowStore {
  constructor(
    private readonly database: Database,
    private readonly now: () => Date = () => new Date(),
    private readonly scope = RUNNER_SCOPE,
  ) {
    database.exec(SCHEMA)
  }

  /** Los flujos de otro ámbito, sobre la misma base. */
  forScope(scope: string): SqliteFlowStore {
    return new SqliteFlowStore(this.database, this.now, scope)
  }

  list(): Flow[] {
    return this.database
      .query<Row, [string]>('SELECT * FROM flow WHERE scope = ? ORDER BY created_at, id')
      .all(this.scope)
      .map(flow)
  }

  get(id: string): Flow | undefined {
    const row = this.database
      .query<Row, [string, string]>('SELECT * FROM flow WHERE id = ? AND scope = ?')
      .get(id, this.scope)
    return row ? flow(row) : undefined
  }

  create(input: FlowInput): Flow {
    const id = globalThis.crypto.randomUUID()
    const at = this.now().toISOString()
    this.database
      .query(
        'INSERT INTO flow (id, scope, created_at, updated_at, body_json) VALUES (?, ?, ?, ?, ?)',
      )
      .run(id, this.scope, at, at, JSON.stringify(input))
    return this.get(id) as Flow
  }

  update(id: string, input: FlowInput): Flow | undefined {
    const result = this.database
      .query('UPDATE flow SET updated_at = ?, body_json = ? WHERE id = ? AND scope = ?')
      .run(this.now().toISOString(), JSON.stringify(input), id, this.scope)
    return result.changes ? this.get(id) : undefined
  }

  remove(id: string): boolean {
    return (
      this.database.query('DELETE FROM flow WHERE id = ? AND scope = ?').run(id, this.scope)
        .changes > 0
    )
  }
}
