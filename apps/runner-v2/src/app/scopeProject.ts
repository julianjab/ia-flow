/**
 * El proyecto sintético de un ámbito: lo que el runner necesita para tratarlo como un proyecto más
 * (board, repos, ajustes) sin un `project.yaml` propio. Los ajustes salen de la plantilla; el
 * board y los repos, del ámbito. Puro.
 */
import type { ProjectBoard } from '../config/boardConfig.js'
import type { ProjectConfig, ProjectTemplate, RepoDef } from '../config/RunnerConfig.js'
import { type AppScope, repoKey, sourceIdOf } from './AppScope.js'

/** Un repo usa los issues de sí mismo con las columnas de la plantilla; un Project, su Project v2. */
function scopeBoard(scope: AppScope, template: ProjectTemplate): ProjectBoard {
  const { board } = scope
  if ('number' in board) {
    return {
      board: { owner: board.owner, number: board.number, ownerKind: board.ownerKind },
      boardKind: 'projects-v2',
    }
  }
  const columns = template.file.board
  if (typeof columns === 'string') {
    throw new Error(
      `la plantilla "${template.name}" no trae columnas de un board de issues: no se puede prender en un repo`,
    )
  }
  return {
    board: { owner: board.owner, number: 0 },
    boardKind: 'issues',
    issuesBoard: {
      statuses: columns.statuses,
      ...(columns.statusPrefix ? { statusPrefix: columns.statusPrefix } : {}),
    },
  }
}

function repoDef(ref: string, projectId: string): RepoDef {
  const [owner = '', repo = ''] = ref.split('/')
  return { name: repo, githubOwner: owner, githubRepo: repo, projectId }
}

/**
 * El `ProjectConfig` de `scope`, con id = el de su fuente. `excluded`: los repos (`owner/repo`) que
 * corren otro flujo —un ámbito `repo` propio de la misma instalación— y por eso un Project no los
 * toma (decisión `t187-ambito`: un repo corre un solo flujo).
 */
export function scopeProject(
  scope: AppScope,
  template: ProjectTemplate,
  excluded: ReadonlySet<string> = new Set(),
): ProjectConfig {
  const id = sourceIdOf(scope)
  return {
    id,
    dir: template.dir,
    ...scopeBoard(scope, template),
    ...template.settings,
    // Sólo un Project cede repos: un ámbito `repo` es su propio repo.
    repos: scope.repos
      .filter((repo) => scope.kind === 'repo' || !excluded.has(repoKey(repo)))
      .map((repo) => repoDef(repo, id)),
    // Las actions son las de la plantilla (su scope en `actions/loader.ts`): el ámbito no trae código.
    actions: [],
    // La fuente vive en la base; esto es sólo cómo se lee la plantilla para sembrarla.
    source: { spec: () => template.spec(scope.vars), watch: [] },
    installationId: scope.installationId,
    template: template.name,
  }
}

/** Los repos de los ámbitos `repo` de una instalación: los que ningún Project de ella corre. */
export function separatedRepos(scopes: AppScope[], installationId: number): Set<string> {
  return new Set(
    scopes
      .filter((scope) => scope.installationId === installationId && scope.kind === 'repo')
      .flatMap((scope) => scope.repos.map(repoKey)),
  )
}
