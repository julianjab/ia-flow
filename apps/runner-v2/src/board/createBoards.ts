import type { GithubClient } from '@ia-flow/github-api'
import { createLogger } from '@ia-flow/telemetry'
import type { ProjectRegistry } from '../config/ProjectRegistry.js'
import type { ProjectConfig } from '../config/RunnerConfig.js'
import { BoardReader } from '../inbox/BoardReader.js'
import type { Board } from './Board.js'
import { Boards } from './Boards.js'
import { IssuesBoard } from './IssuesBoard.js'
import { ProjectsV2Board } from './ProjectsV2Board.js'

const log = createLogger('ia-flow-runner-v2.board')

/** Lo que comparten los boards de todos los proyectos. */
export interface BoardDeps {
  github: GithubClient
  /** Un solo lector para todos: su cache es por board y el webhook de uno suelta el de todos. */
  reader: BoardReader
  /** `inbox.labels.blocked`: cómo se llama el label de "trabada". */
  blockedLabel?: string
}

/** El board de UN proyecto, según su `boardKind`. */
export function boardFor(project: ProjectConfig, deps: BoardDeps): Board {
  const { github, reader, blockedLabel } = deps
  return project.boardKind === 'issues'
    ? new IssuesBoard(project.id, github, {
        repos: project.repos.map((repo) => ({
          owner: repo.githubOwner as string,
          repo: repo.githubRepo as string,
        })),
        ...project.issuesBoard,
        ...(blockedLabel ? { blockedLabel } : {}),
        ...(project.stacking ? { stackingLabel: project.stacking.label } : {}),
        // Lo que el runner escribe además de la columna: el tipo y la marca "en curso".
        fields: ['Task Type', ...(project.workingMarker ? [project.workingMarker.field] : [])],
      })
    : new ProjectsV2Board(project.id, project.board, github, reader, project.stacking?.label)
}

/** El board de cada proyecto del registro, con la identidad del runner: los de ahora y, en vivo,
 *  los que entren o salgan. */
export function createBoards(
  registry: ProjectRegistry,
  github: GithubClient,
  /** `inbox.labels.blocked`: cómo se llama el label de "trabada". */
  blockedLabel?: string,
): Boards {
  const deps: BoardDeps = {
    github,
    reader: new BoardReader(github),
    ...(blockedLabel ? { blockedLabel } : {}),
  }
  // Una relectura en segundo plano que falla deja la bandeja con lo que tenía: sólo se anota.
  const boards = new Boards(
    registry.list().map((project) => boardFor(project, deps)),
    {
      onError: (error) =>
        log.warn(`relectura del board: ${error instanceof Error ? error.message : String(error)}`),
    },
  )
  registry.onChange((change) => {
    if ('added' in change) boards.add(boardFor(change.added, deps))
    else boards.remove(change.removed.id)
  })
  return boards
}
