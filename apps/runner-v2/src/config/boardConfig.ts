/**
 * El `board:` de un proyecto en `project.yaml`: de qué es (un GitHub Project v2, los issues de sus
 * repos con la columna en un label, o con la columna en el Status nativo del issue) y cómo se
 * identifica. La implementación de cada uno vive en `src/board/`.
 */
import { z } from 'zod'

/**
 * Un board que son los issues de los repos del catálogo del proyecto (`repos/`): el estado de cada
 * uno vive en sus labels (`status:build`). Sin Project v2: funciona con el token de una GitHub App.
 */
export const IssuesBoardSchema = z.strictObject({
  kind: z.literal('issues'),
  /** Las columnas, en orden de avance. Obligatorias: un label guarda la columna en minúsculas y con
   *  guiones (`status:in-progress`), y sólo la lista sabe que es `In Progress`; además el orden
   *  decide cuál vale si una card queda con dos. */
  statuses: z.array(z.string().min(1)).min(1),
  /** El prefijo de los labels de columna. Default: `status:`. */
  statusPrefix: z.string().min(1).optional(),
})
export type IssuesBoardConfig = z.infer<typeof IssuesBoardSchema>

/** Los Status nativos de un issue de GitHub («repository boards», public preview): un conjunto fijo
 *  e igual en todos los repos. */
export const NATIVE_ISSUE_STATUSES = [
  'Draft',
  'Backlog',
  'Todo',
  'In progress',
  'In review',
  'Done',
  'Not planned',
  'Duplicate',
] as const

/**
 * Un board de issues cuya columna sale del Status nativo del issue (`issue.status`), no de un label:
 * `statusMap` dice a qué Status va cada columna. Varias columnas pueden compartir un Status (Refine,
 * Build y Tests → `In progress`): entre ellas decide el label de columna de `kind: issues`
 * (`status:build`). Opt-in: GitHub lo tiene en public preview.
 */
export const IssueStatusBoardSchema = z
  .strictObject({
    kind: z.literal('issue-status'),
    /** Las columnas del proyecto, en orden de avance. */
    statuses: z.array(z.string().min(1)).min(1),
    /** Columna → Status nativo. Cada columna de `statuses` tiene el suyo. */
    statusMap: z.record(z.string(), z.enum(NATIVE_ISSUE_STATUSES)),
    /** El prefijo de los labels de columna, para las que comparten Status. Default: `status:`. */
    statusPrefix: z.string().min(1).optional(),
  })
  .superRefine((board, ctx) => {
    for (const column of board.statuses) {
      if (!(column in board.statusMap)) {
        ctx.addIssue({
          code: 'custom',
          path: ['statusMap'],
          message: `la columna "${column}" no tiene Status nativo`,
        })
      }
    }
    for (const column of Object.keys(board.statusMap)) {
      if (!board.statuses.includes(column)) {
        ctx.addIssue({
          code: 'custom',
          path: ['statusMap', column],
          message: `"${column}" no es una columna de statuses`,
        })
      }
    }
  })
export type IssueStatusBoardConfig = z.infer<typeof IssueStatusBoardSchema>

const PROJECT_URL = /github\.com\/(?:orgs|users)\/[^/]+\/projects\/\d+/

/** El board del proyecto: un GitHub Project v2 —`https://github.com/orgs/<org>/projects/<n>`, o el
 *  de una cuenta personal: `https://github.com/users/<login>/projects/<n>`— o los issues de sus
 *  repos (`{ kind: issues }` o `{ kind: issue-status }`). No es una `z.union`: una unión dice sólo
 *  "Invalid input" y esconde qué campo del objeto falla (p. ej. que faltan las `statuses`). */
export const BoardSchema = z
  .unknown()
  .transform((value, ctx): string | IssuesBoardConfig | IssueStatusBoardConfig => {
    if (typeof value === 'string' && PROJECT_URL.test(value)) return value
    if (typeof value === 'object' && value !== null) {
      const native = (value as { kind?: unknown }).kind === 'issue-status'
      const parsed = (native ? IssueStatusBoardSchema : IssuesBoardSchema).safeParse(value)
      if (parsed.success) return parsed.data
      for (const issue of parsed.error.issues) {
        const where = issue.path.length > 0 ? `${issue.path.join('.')}: ` : ''
        ctx.addIssue({ code: 'custom', message: `board.${where}${issue.message}` })
      }
      return z.NEVER
    }
    ctx.addIssue({
      code: 'custom',
      message:
        'board: un GitHub Project v2 (de org o de usuario), { kind: issues } o { kind: issue-status }',
    })
    return z.NEVER
  })
export type BoardFile = z.infer<typeof BoardSchema>

/** Lo que el runner sabe del board de un proyecto una vez leído. */
export interface ProjectBoard {
  /** Cómo se identifica el board. Un Project v2: su dueño y número (`ownerKind`, el segmento de la
   *  URL: `orgs` o `users`). Uno de issues no tiene número (0) y su dueño es el del primer repo. */
  board: { owner: string; number: number; ownerKind?: 'orgs' | 'users' }
  /** De qué es el board: un Project v2 de GitHub o los issues de sus repos (con la columna en un
   *  label, o en el Status nativo del issue). */
  boardKind: 'projects-v2' | 'issues' | 'issue-status'
  /** Sólo con un board de issues: las columnas y el prefijo de sus labels; con `issue-status`,
   *  además el Status nativo de cada columna. */
  issuesBoard?: { statuses: string[]; statusPrefix?: string; statusMap?: Record<string, string> }
}

/** Los repos del catálogo, en lo que un board de issues necesita de ellos. */
interface CatalogRepo {
  name: string
  githubOwner?: string | undefined
  githubRepo?: string | undefined
}

function parseProjectUrl(url: string): ProjectBoard['board'] {
  const match = url.match(/github\.com\/(orgs|users)\/([^/]+)\/projects\/(\d+)/) as RegExpMatchArray
  return {
    owner: match[2] as string,
    number: Number(match[3]),
    ownerKind: match[1] as 'orgs' | 'users',
  }
}

/** El board de un proyecto: el Project v2 de su URL, o —`kind: issues`/`issue-status`— los repos
 *  del catálogo. */
export function readBoard(board: BoardFile, repos: CatalogRepo[], where: string): ProjectBoard {
  if (typeof board === 'string') {
    return { board: parseProjectUrl(board), boardKind: 'projects-v2' }
  }
  const first = repos[0]
  if (!first) {
    throw new Error(`${where}: board: { kind: ${board.kind} } necesita algún repo en \`repos\``)
  }
  const missing = repos.find((repo) => !repo.githubOwner || !repo.githubRepo)
  if (missing) {
    throw new Error(
      `${where}: board: { kind: ${board.kind} } necesita githubOwner y githubRepo en cada repo (falta en "${missing.name}")`,
    )
  }
  return {
    board: { owner: first.githubOwner as string, number: 0 },
    boardKind: board.kind,
    issuesBoard: {
      statuses: board.statuses,
      ...(board.statusPrefix ? { statusPrefix: board.statusPrefix } : {}),
      ...(board.kind === 'issue-status' ? { statusMap: board.statusMap } : {}),
    },
  }
}
