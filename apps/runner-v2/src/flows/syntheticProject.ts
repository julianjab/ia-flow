/**
 * El proyecto de un flujo que la config no tiene (uno nuevo): armado con su board y sus repos,
 * sólo para ver si cargaría. Las acciones de proyecto (`update_issue`, `create_github_issue`…) se
 * arman con el proyecto de la fuente; sin uno, no cargan.
 */
import type { FlowInput } from '@ia-flow/shared'
import type { ProjectConfig } from '../config/RunnerConfig.js'
import { ISSUE_STATUSES } from './flowCatalog.js'

/** El id de su fuente: no es un proyecto de la config. */
export const FLOW_SOURCE = 'flow'

export function syntheticProject(flow: Pick<FlowInput, 'source' | 'repos'>): ProjectConfig {
  const repos = flow.repos.map((ref) => {
    const [githubOwner = '', githubRepo = ''] = ref.split('/')
    return { name: githubRepo, githubOwner, githubRepo, projectId: FLOW_SOURCE }
  })
  const board =
    flow.source.kind === 'project'
      ? {
          board: { owner: flow.source.owner, number: flow.source.number },
          boardKind: 'projects-v2' as const,
        }
      : {
          board: { owner: repos[0]?.githubOwner ?? '', number: 0 },
          boardKind: 'issues' as const,
          issuesBoard: { statuses: [...ISSUE_STATUSES] },
        }
  return {
    id: FLOW_SOURCE,
    dir: '',
    ...board,
    when: [],
    workingMarker: null,
    taskActions: {},
    slackReview: {},
    repos,
    actions: [],
    source: {
      spec: () => {
        throw new Error('un proyecto armado con un flujo no tiene fuente en disco')
      },
      watch: [],
    },
  }
}
