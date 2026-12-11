import { YamlDefinitionSource } from '@ia-flow/agent-engine-datasource-yaml'
import type { FlowSource } from '@ia-flow/shared'
import type { ProjectConfig } from '../config/RunnerConfig.js'
import type { Definitions } from './loadDefinitions.js'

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

/** Las definiciones de un proyecto como están en disco. */
export function projectDefinitions(project: ProjectConfig): Definitions {
  const { source, agents, pipelines } = new YamlDefinitionSource({
    id: project.id,
    ...project.source,
  }).read()
  return { source, agents, pipelines }
}
