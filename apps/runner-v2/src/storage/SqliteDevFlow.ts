/**
 * `DevFlowStore` sobre la base del runner: una fila por repo de una instalación (prendido, notas)
 * y una por instalación con «pausar todo».
 */

import type { Database } from 'bun:sqlite'
import type { DevFlowEntry, DevFlowStore } from '../flows/devFlow/DevFlowStore.js'

const SCHEMA = `CREATE TABLE IF NOT EXISTS dev_flow_repo (
    installation INTEGER NOT NULL,
    repo         TEXT NOT NULL,
    enabled      INTEGER NOT NULL,
    notes        TEXT NOT NULL DEFAULT '',
    updated_at   TEXT NOT NULL,
    PRIMARY KEY (installation, repo)
  );
  CREATE TABLE IF NOT EXISTS dev_flow_state (
    installation INTEGER PRIMARY KEY,
    paused       INTEGER NOT NULL
  )`

interface Row {
  repo: string
  enabled: number
  notes: string
  updated_at: string
}

const entry = (row: Row): DevFlowEntry => ({
  repo: row.repo,
  enabled: row.enabled === 1,
  notes: row.notes,
  updated_at: row.updated_at,
})

export class SqliteDevFlow implements DevFlowStore {
  constructor(
    private readonly database: Database,
    private readonly now: () => Date = () => new Date(),
  ) {
    database.exec(SCHEMA)
  }

  list(installation: number): DevFlowEntry[] {
    return this.database
      .query<Row, [number]>(
        'SELECT repo, enabled, notes, updated_at FROM dev_flow_repo WHERE installation = ? ORDER BY repo',
      )
      .all(installation)
      .map(entry)
  }

  set(
    installation: number,
    repo: string,
    change: { enabled: boolean; notes?: string },
  ): DevFlowEntry {
    const updated_at = this.now().toISOString()
    this.database
      .query(
        `INSERT INTO dev_flow_repo (installation, repo, enabled, notes, updated_at)
         VALUES (?1, ?2, ?3, COALESCE(?4, ''), ?5)
         ON CONFLICT (installation, repo) DO UPDATE SET
           enabled = ?3, notes = COALESCE(?4, notes), updated_at = ?5`,
      )
      .run(installation, repo, change.enabled ? 1 : 0, change.notes ?? null, updated_at)
    return this.list(installation).find((e) => e.repo === repo) as DevFlowEntry
  }

  paused(installation: number): boolean {
    const row = this.database
      .query<{ paused: number }, [number]>(
        'SELECT paused FROM dev_flow_state WHERE installation = ?',
      )
      .get(installation)
    return row?.paused === 1
  }

  setPaused(installation: number, paused: boolean): void {
    this.database
      .query(
        `INSERT INTO dev_flow_state (installation, paused) VALUES (?1, ?2)
         ON CONFLICT (installation) DO UPDATE SET paused = ?2`,
      )
      .run(installation, paused ? 1 : 0)
  }
}
