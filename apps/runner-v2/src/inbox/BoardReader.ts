/**
 * Las cards abiertas de un board (GitHub Project v2), con lo que la bandeja clasifica: status, tipo,
 * labels, cuándo cambió, qué la bloquea, el PR que la cierra y su épica. Con la identidad del
 * runner y un cache corto por board: la bandeja se pide seguido y cada webhook del board lo
 * invalida.
 */
import { Condition, type ConditionRow } from '@ia-flow/agent-engine'
import type { GithubClient } from '@ia-flow/github-api'
import type { BoardCard, BoardEpic, BoardMeta } from '@ia-flow/github-tools'
import { invalidateMemoized, memoize } from '@ia-flow/shared'
import {
  cardPeople,
  ISSUE_PEOPLE,
  PR_REVIEW_REQUESTS,
  type RawIssuePeople,
  type RawPrPeople,
} from './cardPeople.js'
import { PR_CI, prCi, type RawPrCi } from './prCi.js'

export interface BoardSpec {
  projectId: string
  board: { owner: string; number: number; ownerKind?: 'orgs' | 'users' }
  /** Qué cards son del proyecto (`project.yaml` → `when`): las demás no se muestran. */
  when?: ConditionRow[]
  /** Su catálogo de repos (`owner/repo`): donde se abre un issue para su board. */
  repos?: string[]
  /** El proyecto apila PRs (`stacking`): el PR de una card también sale de la rama vinculada a su
   *  issue (un PR apilado, que GitHub no vincula). Sin esto ni se pide. */
  stacking?: boolean
}

/** El `item` de una card, con la misma forma que el evento de la task que arma el intake
 *  (`intake/payload.ts`): lo que mira el `when` del proyecto. */
export function cardItem(card: BoardCard) {
  return {
    status: card.status,
    // Como el intake: `Task Type` en minúsculas; sin él, `technical`.
    type: (card.taskType ?? 'technical').toLowerCase(),
    repos: [card.ref.split('#')[0]?.split('/')[1] ?? ''],
    labels: card.labels,
    blocked: card.blockedBy.length > 0,
  }
}

/** Si la card es del proyecto: cumple su `when` (sin `when`, todas). */
export function inProject(spec: Pick<BoardSpec, 'when'>, card: BoardCard): boolean {
  const when = (spec.when ?? []).map((row) => new Condition(row))
  return Condition.evaluateAll(when, { item: cardItem(card) })
}

export type { BoardMeta }

/** La página de un Project v2, de una org (`orgs`, por defecto) o de una cuenta personal (`users`). */
export const projectUrl = (board: BoardSpec['board']) =>
  `https://github.com/${board.ownerKind ?? 'orgs'}/${board.owner}/projects/${board.number}`

interface MetaPage {
  repositoryOwner?: {
    projectV2?: {
      url: string
      views: { nodes: Array<{ number: number; layout: string }> }
      field?: { options?: Array<{ name: string }> } | null
    } | null
  } | null
}

// `repositoryOwner` resuelve tanto una org como una cuenta personal: `ProjectV2Owner` los une.
const metaQuery = `query($owner: String!, $number: Int!) {
  repositoryOwner(login: $owner) {
    ... on ProjectV2Owner {
      projectV2(number: $number) {
        url
        views(first: 20) { nodes { number layout } }
        field(name: "Status") { ... on ProjectV2SingleSelectField { options { name } } }
      }
    }
  }
}`

/** Los links y columnas de un Project, de su respuesta de GraphQL. */
export function toBoardMeta(data: MetaPage, board: BoardSpec['board']): BoardMeta {
  const project = data.repositoryOwner?.projectV2
  const url = project?.url ?? projectUrl(board)
  const view = project?.views.nodes.find((node) => node.layout === 'BOARD_LAYOUT')
  return {
    url,
    boardUrl: view ? `${url}/views/${view.number}` : url,
    statuses: project?.field?.options?.map((option) => option.name) ?? [],
  }
}

interface RawIssueRef {
  number: number
  state: string
  url?: string
  repository: { name: string; owner: { login: string } }
}

interface RawBoardItem {
  id: string
  updatedAt: string
  isArchived?: boolean
  fieldValues?: { nodes: Array<{ name?: string; field?: { name?: string } }> }
  content?: RawIssuePeople & {
    number?: number
    title?: string
    url?: string
    state?: string
    repository?: { name: string; owner: { login: string } }
    labels?: { nodes: Array<{ name: string }> }
    closedByPullRequestsReferences?: { nodes: Array<RawIssueRef & RawPrPeople & RawPrCi> }
    /** Las ramas vinculadas al issue y su PR abierto: el de un PR apilado, que GitHub no lista en
     *  `closedByPullRequestsReferences` (no vincula un PR que no apunta a la default branch). */
    linkedBranches?: {
      nodes: Array<{
        ref?: {
          associatedPullRequests?: {
            nodes: Array<{ number: number; url?: string } & RawPrPeople & RawPrCi>
          }
        } | null
      }>
    }
    blockedBy?: { nodes: RawIssueRef[] }
    parent?: RawParent | null
  }
}

interface RawParent {
  number: number
  title?: string
  repository: { name: string; owner: { login: string } }
  subIssuesSummary?: { completed: number; total: number } | null
}

interface ItemsPage {
  repositoryOwner?: {
    projectV2?: {
      items: { pageInfo: { hasNextPage: boolean; endCursor: string | null }; nodes: RawBoardItem[] }
    } | null
  } | null
}

const ISSUE_REF = 'number state url repository { name owner { login } }'

/** El PR que cierra la card, con el CI de su head. */
const PR_REF = `${ISSUE_REF} ${PR_CI}`

/** Lo que GitHub puede no exponer todavía: si la query lo rechaza, se pide sin eso. */
interface Optional {
  blockers: boolean
  epic: boolean
  /** `items(query: "is:open")`: GitHub filtra los cerrados de su lado. Un Project con historia
   *  tiene mucho más cerrado que abierto (acme#119: 203 items, 28 abiertos): sin el filtro son
   *  3 páginas pesadas en serie (~4,5 s); con él, una (~0,9 s). */
  openOnly: boolean
}

const PARENT =
  'parent { number title repository { name owner { login } } subIssuesSummary { completed total } }'

const LINKED_PR = `linkedBranches(first: 5) { nodes { ref { associatedPullRequests(states: OPEN, first: 1) { nodes { number url ${PR_REVIEW_REQUESTS} ${PR_CI} } } } } }`

const itemsQuery = (
  { blockers, epic, openOnly }: Optional,
  stacking: boolean,
) => `query($owner: String!, $number: Int!, $after: String) {
  repositoryOwner(login: $owner) {
    ... on ProjectV2Owner {
    projectV2(number: $number) {
      items(first: 100, after: $after${openOnly ? ', query: "is:open"' : ''}) {
        pageInfo { hasNextPage endCursor }
        nodes {
          id updatedAt isArchived
          fieldValues(first: 30) {
            nodes {
              ... on ProjectV2ItemFieldSingleSelectValue {
                name
                field { ... on ProjectV2SingleSelectField { name } }
              }
            }
          }
          content {
            ... on Issue {
              number title url state
              repository { name owner { login } }
              labels(first: 30) { nodes { name } }
              ${ISSUE_PEOPLE}
              closedByPullRequestsReferences(first: 5, includeClosedPrs: false) { nodes { ${PR_REF} ${PR_REVIEW_REQUESTS} } }
              ${stacking ? LINKED_PR : ''}
              ${blockers ? `blockedBy(first: 20) { nodes { ${ISSUE_REF} } }` : ''}
              ${epic ? PARENT : ''}
            }
          }
        }
      }
    }
    }
  }
}`

/** Tope de páginas por board: 1000 cards. */
const MAX_PAGES = 10

const refOf = (issue: Pick<RawIssueRef, 'number' | 'repository'>): string =>
  `${issue.repository.owner.login}/${issue.repository.name}#${issue.number}`

/** La épica de una card: su issue padre y cuántos de sus sub-issues cerraron. */
export function toEpic(parent: RawParent | null | undefined): BoardEpic | undefined {
  if (!parent) return undefined
  return {
    ref: refOf(parent),
    title: parent.title ?? '',
    done: parent.subIssuesSummary?.completed ?? 0,
    total: parent.subIssuesSummary?.total ?? 0,
  }
}

/** Una card del board, si es un issue abierto. */
export function toBoardCard(item: RawBoardItem, spec: BoardSpec): BoardCard | undefined {
  const issue = item.content
  if (item.isArchived || !issue?.repository || issue.number === undefined) return undefined
  if (issue.state !== 'OPEN') return undefined
  const labels = (issue.labels?.nodes ?? []).map((label) => label.name)
  const field = (name: string) =>
    item.fieldValues?.nodes.find((value) => value.field?.name === name)?.name
  const pr =
    issue.closedByPullRequestsReferences?.nodes.find((ref) => ref.state === 'OPEN') ??
    issue.linkedBranches?.nodes.flatMap((node) => node.ref?.associatedPullRequests?.nodes ?? [])[0]
  const status = field('Status')
  const taskType = field('Task Type')
  const epic = toEpic(issue.parent)
  const ci = pr ? prCi(pr) : undefined
  return {
    ref: `${issue.repository.owner.login}/${issue.repository.name}#${issue.number}`,
    itemId: item.id,
    projectId: spec.projectId,
    title: issue.title ?? '',
    url: issue.url ?? '',
    ...(status ? { status } : {}),
    ...(taskType ? { taskType } : {}),
    labels,
    updatedAt: item.updatedAt,
    blockedBy: (issue.blockedBy?.nodes ?? [])
      .filter((blocker) => blocker.state === 'OPEN')
      .map(refOf),
    ...(pr ? { pr: { number: pr.number, url: pr.url ?? '' } } : {}),
    ...(ci ? { ci } : {}),
    ...(epic ? { epic } : {}),
    ...cardPeople(issue, pr),
  }
}

export class BoardReader {
  /** GitHub todavía no expone `blockedBy` ni `parent`/`subIssuesSummary` en todos lados: lo que
   *  la query rechace, se deja de pedir. */
  private readonly optional: Optional = { blockers: true, epic: true, openOnly: true }

  constructor(private readonly client: GithubClient) {}

  /** Las cards de un board, cacheadas un minuto; `refresh` (o un webhook) relee. */
  @memoize({
    ttlMs: 60_000,
    key: (spec: BoardSpec) =>
      `${spec.board.owner}/${spec.board.number}${spec.stacking ? ':stacking' : ''}`,
  })
  cards(spec: BoardSpec): Promise<BoardCard[]> {
    return this.read(spec)
  }

  /** Los links y columnas del Project: casi no cambian, se releen cada diez minutos. Si GitHub no
   *  responde, los links que se pueden armar sin preguntar y columnas sin orden. */
  @memoize({
    ttlMs: 10 * 60_000,
    key: (spec: BoardSpec) => `${spec.board.owner}/${spec.board.number}`,
  })
  meta(spec: BoardSpec): Promise<BoardMeta> {
    const { owner, number } = spec.board
    return this.client
      .graphql<MetaPage>(metaQuery, { owner, number })
      .then((data) => toBoardMeta(data, spec.board))
      .catch(() => toBoardMeta({}, spec.board))
  }

  /** Lo próximo que se pida, se relee (un webhook de ese board, una acción desde la bandeja). */
  invalidate(): void {
    invalidateMemoized(this, 'cards')
  }

  private async read(spec: BoardSpec): Promise<BoardCard[]> {
    const cards: BoardCard[] = []
    let after: string | null = null
    for (let page = 0; page < MAX_PAGES; page++) {
      const data = await this.page(spec, after)
      const items = data.repositoryOwner?.projectV2?.items
      if (!items) {
        throw new Error(`board ${spec.board.owner}#${spec.board.number}: no existe o no hay acceso`)
      }
      for (const item of items.nodes) {
        const card = toBoardCard(item, spec)
        if (card) cards.push(card)
      }
      if (!items.pageInfo.hasNextPage) break
      after = items.pageInfo.endCursor
    }
    return cards
  }

  private async page(spec: BoardSpec, after: string | null): Promise<ItemsPage> {
    const variables = { owner: spec.board.owner, number: spec.board.number, after }
    for (;;) {
      try {
        return await this.client.graphql<ItemsPage>(
          itemsQuery(this.optional, spec.stacking === true),
          variables,
        )
      } catch (err) {
        if (!this.degrade((err as Error).message)) throw err
      }
    }
  }

  /** Deja de pedir lo que el error rechaza; `false` si no era nada de eso (y hay que fallar). */
  private degrade(message: string): boolean {
    if (this.optional.epic && /\bparent\b|subIssuesSummary/.test(message)) {
      this.optional.epic = false
      return true
    }
    if (this.optional.blockers && /blockedBy/.test(message)) {
      this.optional.blockers = false
      return true
    }
    // Un GitHub (o un GHES) sin `items(query:)`: se pagina todo y se filtran los cerrados acá.
    if (this.optional.openOnly && /\bquery\b/.test(message)) {
      this.optional.openOnly = false
      return true
    }
    return false
  }
}
