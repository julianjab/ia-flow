import type { AppRepo, AppScopeSummary } from '@ia-flow/shared'

// La pantalla 1 · Ámbito, pura: de los ámbitos con flujo y los repos de la instalación, el árbol
// que se dibuja. Un proyecto con sus repos colgados; cada repo, «Propio» (separado: tiene su ámbito
// con `separated_from`) o «Sigue a <proyecto>». Debajo, los repos con flujo propio que no están en
// ningún proyecto, y los repos sin flujo (T187: un flujo por repo y siempre se ve cuál corre).

export interface RepoRow {
  fullName: string
  /** El ámbito propio del repo, si lo tiene. */
  scope?: AppScopeSummary
  /** El proyecto cuyo flujo corre en el repo (sólo si no tiene uno propio). */
  follows?: AppScopeSummary
}

export interface ProjectRow {
  scope: AppScopeSummary
  repos: RepoRow[]
}

export interface ScopeTree {
  projects: ProjectRow[]
  /** Repos con flujo propio fuera de todo proyecto. */
  repos: RepoRow[]
  /** Repos de la instalación sin flujo. */
  idle: AppRepo[]
}

const key = (fullName: string) => fullName.toLowerCase()

/** El nombre de un proyecto como lo ve la persona: `owner #N`. */
export function projectName(scope: AppScopeSummary): string {
  return 'number' in scope.board ? `${scope.board.owner} #${scope.board.number}` : scope.id
}

/** El `owner/repo` de un ámbito de repo. */
export function repoName(scope: AppScopeSummary): string {
  return 'repo' in scope.board
    ? `${scope.board.owner}/${scope.board.repo}`
    : (scope.repos[0] ?? scope.id)
}

export function scopeTree(
  scopes: readonly AppScopeSummary[],
  repos: readonly AppRepo[],
): ScopeTree {
  const repoScopes = new Map(
    scopes.filter((s) => s.kind === 'repo').map((s) => [key(repoName(s)), s]),
  )
  const listed = new Set<string>()
  const projects = scopes
    .filter((s) => s.kind === 'project')
    .map((scope) => ({
      scope,
      repos: scope.repos.map((fullName) => {
        listed.add(key(fullName))
        const own = repoScopes.get(key(fullName))
        return own ? { fullName, scope: own } : { fullName, follows: scope }
      }),
    }))
  const standalone = [...repoScopes.values()]
    .filter((scope) => !listed.has(key(repoName(scope))))
    .map((scope) => ({ fullName: repoName(scope), scope }))
  const flowing = new Set([...listed, ...repoScopes.keys()])
  return {
    projects,
    repos: standalone,
    idle: repos.filter((repo) => !flowing.has(key(repo.full_name))),
  }
}
