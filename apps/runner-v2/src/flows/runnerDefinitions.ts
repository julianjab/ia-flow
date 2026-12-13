import { readFileSync } from 'node:fs'
import { YamlDefinitionSource } from '@ia-flow/agent-engine-datasource-yaml'
import type { Catalogs } from '@ia-flow/agent-engine-definitions'
import type { FlowSource } from '@ia-flow/shared'
import type { ProjectConfig } from '../config/RunnerConfig.js'
import type { FlowConfig, FlowRunner } from './flowConfig.js'
import type { Definitions } from './loadDefinitions.js'
import { syntheticProject } from './syntheticProject.js'

/**
 * El proyecto de la config que corresponde a un flujo: el que lee su Project v2, o el de su board
 * de issues. Ahí están las piezas que el flujo dejó a mano y su `source.yaml`.
 */
export function projectOf(
  source: FlowSource,
  projects: ProjectConfig[],
): ProjectConfig | undefined {
  if (source.kind === 'issues') return projects.find((project) => project.id === source.project)
  if (source.kind !== 'project') return undefined
  return projects.find(
    (project) =>
      project.boardKind === 'projects-v2' &&
      project.board.owner === source.owner &&
      project.board.number === source.number,
  )
}

/** La fuente de un flujo que lee el board de un proyecto. */
function sourceOf(project: ProjectConfig): FlowSource {
  return project.boardKind === 'issues'
    ? { kind: 'issues', project: project.id }
    : { kind: 'project', owner: project.board.owner, number: project.board.number }
}

/** Las definiciones de un proyecto como están en disco. */
export function projectDefinitions(project: ProjectConfig): Definitions {
  const { source, agents, pipelines, conditions } = new YamlDefinitionSource({
    id: project.id,
    ...project.source,
  }).read()
  return { source, agents, pipelines, ...(conditions ? { conditions } : {}) }
}

/** La config de este runner, leída de disco cada vez (se edita en caliente). */
export function runnerFlowConfig(projects: ProjectConfig[]): FlowConfig {
  const byId = (id: string) => projects.find((project) => project.id === id)
  return {
    projectOf: (source) => projectOf(source, projects)?.id,
    project: (id) => {
      const project = byId(id)
      if (!project) return undefined
      return {
        source: sourceOf(project),
        repos: project.repos.flatMap((repo) =>
          repo.githubOwner && repo.githubRepo ? [`${repo.githubOwner}/${repo.githubRepo}`] : [],
        ),
        dir: project.dir,
      }
    },
    definitions: (id) => projectDefinitions(byId(id) as ProjectConfig),
    raw: (path) => readFileSync(path, 'utf8'),
  }
}

/** Con qué carga un flujo en este runner: los catálogos montados, como la fuente del proyecto que
 *  lee su board; si no hay uno, los de un proyecto armado con el flujo. */
export function runnerFlowCatalogs(
  projects: ProjectConfig[],
  mounted: { catalogs: Catalogs; catalogsFor(project: ProjectConfig): Catalogs },
): FlowRunner['catalogs'] {
  return (flow) => {
    const project = projectOf(flow.source, projects)
    if (project) return { sourceId: project.id, catalogs: mounted.catalogs }
    const synthetic = syntheticProject(flow)
    return { sourceId: synthetic.id, catalogs: mounted.catalogsFor(synthetic) }
  }
}
