import type { FlowIssueBoard, FlowProject } from '@ia-flow/shared'
import type { Board } from '../board/Board.js'
import type { ProjectBoard } from '../config/boardConfig.js'
import { projectColumns } from './flowCatalog.js'

/**
 * Los Projects v2 que el runner ya lee, con sus columnas: lo que un flujo puede elegir como fuente.
 * Un board que no responde se deja afuera (se ve en la próxima lectura), sin tumbar el catálogo.
 */
export async function runnerProjects(
  boards: Array<Pick<Board, 'kind' | 'ref' | 'describe' | 'meta'>>,
): Promise<FlowProject[]> {
  const found = await Promise.all(
    boards
      .filter((board) => board.kind === 'projects-v2')
      .map(async (board): Promise<FlowProject | undefined> => {
        const meta = await board.meta().catch(() => undefined)
        if (!meta) return undefined
        return {
          owner: board.ref.owner,
          number: board.ref.number,
          title: board.describe(),
          columns: projectColumns(meta.statuses),
        }
      }),
  )
  const unique = new Map<string, FlowProject>()
  for (const project of found) {
    if (project) unique.set(`${project.owner}#${project.number}`, project)
  }
  return [...unique.values()]
}

/** Los boards de issues (`kind: issues`) de la config, con las columnas que declaran. */
export function runnerIssueBoards(
  projects: Array<ProjectBoard & { id: string }>,
): FlowIssueBoard[] {
  return projects.flatMap((project) =>
    project.boardKind === 'issues' && project.issuesBoard
      ? [{ project: project.id, columns: projectColumns(project.issuesBoard.statuses) }]
      : [],
  )
}
