/**
 * `OwnRunnerStore` sobre la base del runner: una fila por instalación con runner propio
 * (`app_runners`). El secreto de registro va en claro porque el compartido FIRMA con él cada
 * reenvío (y en B7b verificará con él los pedidos del runner propio): un hash no sirve para firmar.
 * Vive en la misma base que los ámbitos (`IA_FLOW_HOME`), nunca en el repo ni en los logs.
 */
import type { Database } from 'bun:sqlite'
import type { OwnRunner, OwnRunnerStore } from '../app/OwnRunners.js'

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS app_runners (
    installation_id    INTEGER PRIMARY KEY,
    url                TEXT NOT NULL,
    secret             TEXT NOT NULL,
    created_at         TEXT NOT NULL,
    rotated_at         TEXT NOT NULL,
    last_forward_at    TEXT,
    last_forward_error TEXT
  )`

interface Row {
  installation_id: number
  url: string
  secret: string
  created_at: string
  rotated_at: string
  last_forward_at: string | null
  last_forward_error: string | null
}

function fromRow(row: Row): OwnRunner {
  return {
    installationId: row.installation_id,
    url: row.url,
    secret: row.secret,
    createdAt: row.created_at,
    rotatedAt: row.rotated_at,
    ...(row.last_forward_at ? { lastForwardAt: row.last_forward_at } : {}),
    ...(row.last_forward_error ? { lastForwardError: row.last_forward_error } : {}),
  }
}

export class SqliteAppRunners implements OwnRunnerStore {
  constructor(private readonly database: Database) {
    database.exec(SCHEMA)
  }

  get(installationId: number): OwnRunner | undefined {
    const row = this.database
      .query<Row, [number]>('SELECT * FROM app_runners WHERE installation_id = ?')
      .get(installationId)
    return row ? fromRow(row) : undefined
  }

  /** Registra o rota: conserva `created_at`, pisa la URL y el secreto, y limpia el último fallo. */
  save(installationId: number, url: string, secret: string, at: string): void {
    this.database
      .query(
        `INSERT INTO app_runners (installation_id, url, secret, created_at, rotated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (installation_id) DO UPDATE SET
           url = excluded.url, secret = excluded.secret, rotated_at = excluded.rotated_at,
           last_forward_at = NULL, last_forward_error = NULL`,
      )
      .run(installationId, url, secret, at, at)
  }

  remove(installationId: number): boolean {
    return (
      this.database.query('DELETE FROM app_runners WHERE installation_id = ?').run(installationId)
        .changes > 0
    )
  }

  noteForward(installationId: number, at: string, error: string | undefined): void {
    this.database
      .query(
        'UPDATE app_runners SET last_forward_at = ?, last_forward_error = ? WHERE installation_id = ?',
      )
      .run(at, error ?? null, installationId)
  }
}
