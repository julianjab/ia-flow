/**
 * El interruptor del flujo de desarrollo (T69), por instalación de la App: qué repos están
 * prendidos, sus notas y «pausar todo». Se lee en cada despacho, sin cache: prender o apagar un
 * repo no reinicia el runner.
 */

export interface DevFlowEntry {
  repo: string
  enabled: boolean
  notes: string
  updated_at: string
}

export interface DevFlowStore {
  /** Los repos con fila (prendidos o apagados alguna vez), ordenados. */
  list(installation: number): DevFlowEntry[]
  /** Prende o apaga un repo; sin `notes`, conserva las que tenía. */
  set(
    installation: number,
    repo: string,
    change: { enabled: boolean; notes?: string },
  ): DevFlowEntry
  paused(installation: number): boolean
  setPaused(installation: number, paused: boolean): void
}

/** Los repos que corren ahora: prendidos y sin «pausar todo». */
export function activeRepos(store: DevFlowStore, installation: number): string[] {
  if (store.paused(installation)) return []
  return store
    .list(installation)
    .filter((entry) => entry.enabled)
    .map((entry) => entry.repo)
}
