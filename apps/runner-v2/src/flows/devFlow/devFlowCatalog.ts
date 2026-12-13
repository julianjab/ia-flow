/**
 * El catálogo de repos de un proyecto con `board: { catalog: dev-flow }` (T69): los repos que el
 * admin de la instalación prende desde la web, con sus notas como `prompt`. Se lee en cada uso,
 * así que prender, apagar o pausar no reinicia el runner.
 */
import type { ProjectConfig, RepoDef } from '../../config/RunnerConfig.js'
import { activeRepos, type DevFlowStore } from './DevFlowStore.js'

/** Los repos prendidos de la instalación como entradas del catálogo; en pausa, ninguno. */
export function devFlowRepos(
  store: DevFlowStore,
  installation: number,
  projectId: string,
): RepoDef[] {
  const notes = new Map(store.list(installation).map((entry) => [entry.repo, entry.notes]))
  return activeRepos(store, installation).map((full) => {
    const [owner, repo] = full.split('/') as [string, string]
    const prompt = notes.get(full)?.trim()
    return {
      name: repo,
      githubOwner: owner,
      githubRepo: repo,
      ...(prompt ? { prompt } : {}),
      projectId,
    }
  })
}

/**
 * Cambia el `repos` de cada proyecto `catalog: dev-flow` por una lectura viva de la tabla. Quien lo
 * copie (un `[...project.repos]`) se queda con el de ese momento: los consumidores lo leen al usarlo.
 */
export function bindDevFlowCatalog(
  projects: ProjectConfig[],
  store: DevFlowStore,
  installation: number,
): ProjectConfig[] {
  const bound = projects.filter((project) => project.catalog === 'dev-flow')
  for (const project of bound) {
    Object.defineProperty(project, 'repos', {
      get: () => devFlowRepos(store, installation, project.id),
      enumerable: true,
      configurable: true,
    })
  }
  return bound
}
