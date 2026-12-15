import type { GithubClient } from '@ia-flow/github-api'
import { createLogger } from '@ia-flow/telemetry'
import type { ProjectRegistry } from '../config/ProjectRegistry.js'
import type { ProjectConfig } from '../config/RunnerConfig.js'
import { BoardReader } from '../inbox/BoardReader.js'
import type { Board } from './Board.js'
import { Boards } from './Boards.js'
import { IssueStatusBoard } from './IssueStatusBoard.js'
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
  /** El cliente y el lector de una instalación de la App: el board de un proyecto con
   *  `installationId` lee y escribe con el token de SU instalación. Sin esto, todos con `github`. */
  installation?: (installationId: number) => Pick<BoardDeps, 'github' | 'reader'>
}

/** El board de UN proyecto, según su `boardKind`. */
export function boardFor(project: ProjectConfig, deps: BoardDeps): Board {
  const { blockedLabel } = deps
  const { github, reader } =
    project.installationId !== undefined && deps.installation
      ? deps.installation(project.installationId)
      : deps
  if (project.boardKind !== 'issues' && project.boardKind !== 'issue-status') {
    return new ProjectsV2Board(project.id, project.board, github, reader, project.stacking?.label)
  }
  const options = {
    repos: project.repos.map((repo) => ({
      owner: repo.githubOwner as string,
      repo: repo.githubRepo as string,
    })),
    ...project.issuesBoard,
    ...(blockedLabel ? { blockedLabel } : {}),
    ...(project.stacking ? { stackingLabel: project.stacking.label } : {}),
    // Lo que el runner escribe además de la columna: el tipo y la marca "en curso".
    fields: ['Task Type', ...(project.workingMarker ? [project.workingMarker.field] : [])],
  }
  const statusMap = project.issuesBoard?.statusMap
  return project.boardKind === 'issue-status' && statusMap
    ? new IssueStatusBoard(project.id, github, {
        ...options,
        statuses: project.issuesBoard?.statuses ?? [],
        statusMap,
      })
    : new IssuesBoard(project.id, github, options)
}

/** El cliente de GitHub de una instalación de la App (`InstallationClients.clientFor`). */
export type ClientFor = (installationId: number) => GithubClient

/** El lector de cada cliente: su cache es por board (`owner/number`) y lee con SU cliente, así que
 *  uno por identidad; un cliente que es el del runner comparte el lector de siempre. */
function installationDeps(
  github: GithubClient,
  reader: BoardReader,
  clientFor: ClientFor,
): NonNullable<BoardDeps['installation']> {
  const readers = new Map<GithubClient, BoardReader>([[github, reader]])
  return (installationId) => {
    const client = clientFor(installationId)
    let own = readers.get(client)
    if (!own) {
      own = new BoardReader(client)
      readers.set(client, own)
    }
    return { github: client, reader: own }
  }
}

/** El board de cada proyecto del registro, con la identidad del runner (o la de su instalación,
 *  con `clientFor`): los de ahora y, en vivo, los que entren o salgan. */
export function createBoards(
  registry: ProjectRegistry,
  github: GithubClient,
  /** `inbox.labels.blocked`: cómo se llama el label de "trabada". */
  blockedLabel?: string,
  clientFor?: ClientFor,
): Boards {
  const reader = new BoardReader(github)
  const deps: BoardDeps = {
    github,
    reader,
    ...(blockedLabel ? { blockedLabel } : {}),
    ...(clientFor ? { installation: installationDeps(github, reader, clientFor) } : {}),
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
