/**
 * Un ámbito de una instalación de la GitHub App: un repo o un GitHub Project v2 con el flujo
 * prendido. Cada uno es una fuente de definiciones propia (`scopeSourceId`) y un proyecto más del
 * runner (`scopeProject`).
 */

export type ScopeKind = 'repo' | 'project'

/** Qué ámbito es: la instalación, si es un repo o un Project, y el id que le da GitHub (el
 *  `repository.id` de un repo; el número del Project en su org o usuario). */
export interface ScopeKey {
  installationId: number
  kind: ScopeKind
  id: string
}

/** El board de un ámbito: un repo usa sus issues; un Project, el Project v2. */
export type ScopeBoard =
  | { owner: string; repo: string }
  | { ownerKind: 'orgs' | 'users'; owner: string; number: number }

/** Un ámbito con el flujo prendido, como se guarda. */
export interface AppScope extends ScopeKey {
  /** La plantilla con la que se sembró (una carpeta de `templates/`). */
  template: string
  board: ScopeBoard
  /** Sus repos (`owner/repo`): un repo, él mismo; un Project, los que listó quien lo prendió. */
  repos: string[]
  /** Las `vars` de su fuente, encima de las de la plantilla (p. ej. `reviewers`). */
  vars: Record<string, unknown>
  createdAt: string
}

/** Dónde se guardan los ámbitos prendidos (`storage/SqliteAppScopes.ts`). */
export interface AppScopeStore {
  /** Todos, o los de una instalación; en el orden en que se prendieron. */
  list(installationId?: number): AppScope[]
  get(key: ScopeKey): AppScope | undefined
  /** Crea o reemplaza. */
  save(scope: AppScope): void
  /** `false` si no estaba. */
  remove(key: ScopeKey): boolean
  /** Las instalaciones en pausa («pausar todo»): sobreviven a un reinicio. */
  pausedInstallations(): number[]
  setPaused(installationId: number, paused: boolean): void
}

/** El id de la fuente (y del proyecto) de un ámbito: `app-<instalación>-<kind>-<id>`. */
export function scopeSourceId(
  installationId: number,
  kind: ScopeKind,
  id: string | number,
): string {
  return `app-${installationId}-${kind}-${id}`
}

export const sourceIdOf = (key: ScopeKey): string =>
  scopeSourceId(key.installationId, key.kind, key.id)

/** `owner/repo` comparable (GitHub no distingue mayúsculas). */
export const repoKey = (repo: string): string => repo.toLowerCase()
