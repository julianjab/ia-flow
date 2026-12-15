/**
 * `AppScopeStore` sobre la base del runner (`runner.sqlite`): una fila por ámbito con el flujo
 * prendido (`app_scopes`) y una por instalación con su pausa (`app_installations`). Las
 * definiciones de cada ámbito no van acá: van en `SqliteDefinitionSource`, en la misma base. `openAppStore` abre los tres (con las muestras de eventos, `SqliteEventSamples`) sobre una conexión propia (en WAL es seguro, como la actividad).
 */
import { Database } from 'bun:sqlite'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { SqliteDefinitionSource } from '@ia-flow/agent-engine-datasource-sqlite'
import type { AppScope, AppScopeStore, ScopeBoard, ScopeKey, ScopeKind } from '../app/AppScope.js'
import { SqliteAppRunners } from './SqliteAppRunners.js'
import { SqliteEventSamples } from './SqliteEventSamples.js'
import { SqliteScopeEvents } from './SqliteScopeEvents.js'
import type { SecretSealer } from './secretSealer.js'

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS app_scopes (
    installation_id INTEGER NOT NULL,
    kind            TEXT NOT NULL,
    scope_id        TEXT NOT NULL,
    template        TEXT NOT NULL,
    board_json      TEXT NOT NULL,
    repos_json      TEXT NOT NULL,
    vars_json       TEXT NOT NULL,
    created_at      TEXT NOT NULL,
    PRIMARY KEY (installation_id, kind, scope_id)
  );
  CREATE TABLE IF NOT EXISTS app_installations (
    installation_id INTEGER PRIMARY KEY,
    paused          INTEGER NOT NULL DEFAULT 0,
    updated_at      TEXT NOT NULL
  )`

interface Row {
  installation_id: number
  kind: string
  scope_id: string
  template: string
  board_json: string
  repos_json: string
  vars_json: string
  created_at: string
}

function fromRow(row: Row): AppScope {
  return {
    installationId: row.installation_id,
    kind: row.kind as ScopeKind,
    id: row.scope_id,
    template: row.template,
    board: JSON.parse(row.board_json) as ScopeBoard,
    repos: JSON.parse(row.repos_json) as string[],
    vars: JSON.parse(row.vars_json) as Record<string, unknown>,
    createdAt: row.created_at,
  }
}

export class SqliteAppScopes implements AppScopeStore {
  constructor(private readonly database: Database) {
    database.exec(SCHEMA)
  }

  list(installationId?: number): AppScope[] {
    const rows =
      installationId === undefined
        ? this.database.query<Row, []>('SELECT * FROM app_scopes ORDER BY rowid').all()
        : this.database
            .query<Row, [number]>(
              'SELECT * FROM app_scopes WHERE installation_id = ? ORDER BY rowid',
            )
            .all(installationId)
    return rows.map(fromRow)
  }

  get({ installationId, kind, id }: ScopeKey): AppScope | undefined {
    const row = this.database
      .query<Row, [number, string, string]>(
        'SELECT * FROM app_scopes WHERE installation_id = ? AND kind = ? AND scope_id = ?',
      )
      .get(installationId, kind, id)
    return row ? fromRow(row) : undefined
  }

  save(scope: AppScope): void {
    // UPSERT y no REPLACE: un REPLACE borra la fila y la vuelve a crear al final (otro rowid).
    this.database
      .query(
        `INSERT INTO app_scopes
           (installation_id, kind, scope_id, template, board_json, repos_json, vars_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (installation_id, kind, scope_id) DO UPDATE SET
           template = excluded.template, board_json = excluded.board_json,
           repos_json = excluded.repos_json, vars_json = excluded.vars_json`,
      )
      .run(
        scope.installationId,
        scope.kind,
        scope.id,
        scope.template,
        JSON.stringify(scope.board),
        JSON.stringify(scope.repos),
        JSON.stringify(scope.vars),
        scope.createdAt,
      )
  }

  remove({ installationId, kind, id }: ScopeKey): boolean {
    const result = this.database
      .query('DELETE FROM app_scopes WHERE installation_id = ? AND kind = ? AND scope_id = ?')
      .run(installationId, kind, id)
    return result.changes > 0
  }

  pausedInstallations(): number[] {
    return this.database
      .query<{ installation_id: number }, []>(
        'SELECT installation_id FROM app_installations WHERE paused = 1 ORDER BY installation_id',
      )
      .all()
      .map((row) => row.installation_id)
  }

  setPaused(installationId: number, paused: boolean): void {
    this.database
      .query(
        `INSERT INTO app_installations (installation_id, paused, updated_at) VALUES (?, ?, ?)
         ON CONFLICT (installation_id) DO UPDATE SET
           paused = excluded.paused, updated_at = excluded.updated_at`,
      )
      .run(installationId, paused ? 1 : 0, new Date().toISOString())
  }
}

/** Lo que la App guarda en la base del runner: sus ámbitos y las definiciones de cada uno. */
export interface AppStore {
  definitions: SqliteDefinitionSource
  scopes: SqliteAppScopes
  /** Los últimos payloads de cada evento de task por instalación (el dry-run). */
  samples: SqliteEventSamples
  /** Los eventos guardados de la fuente de cada ámbito (`event_log`, el replay). */
  events: SqliteScopeEvents
  /** Los runners propios registrados por instalación (B7). */
  runners: SqliteAppRunners
  close(): void
}

/** Abre la parte de la App de la base en `path` (`:memory:` en tests o sin base de ejecuciones). */
export function openAppStore(
  path: string,
  /** Con qué se cifran los secretos de los runners propios (T220). Sin esto, no se guarda ninguno
   *  y una base que ya tiene alguno no abre. */
  sealer?: SecretSealer,
): AppStore {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true })
  const database = new Database(path, { create: true })
  if (path !== ':memory:') database.exec('PRAGMA journal_mode = WAL')
  return {
    definitions: new SqliteDefinitionSource(database),
    scopes: new SqliteAppScopes(database),
    samples: new SqliteEventSamples(database),
    events: new SqliteScopeEvents(database),
    runners: new SqliteAppRunners(database, sealer),
    close: () => database.close(),
  }
}
