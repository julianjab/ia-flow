/**
 * Quién es de una card: los asignados y el autor del issue, y a quién le pidió review su PR. Lo
 * leen las dos queries de la bandeja (`BoardReader`, Project v2; `IssuesBoard`, issues de un repo)
 * con los mismos fragmentos, para que una card diga lo mismo venga del board que venga. Con esto
 * la bandeja se puede filtrar por persona.
 */
import type { BoardCard } from '@ia-flow/github-tools'
import type { InboxRelation } from '@ia-flow/shared'

/** Del issue: quién lo abrió y a quién está asignado. */
export const ISSUE_PEOPLE = 'author { login } assignees(first: 10) { nodes { login } }'

/** Del PR: a quién le pidió review. Sólo personas: un equipo (`Team`) no trae `login`. */
export const PR_REVIEW_REQUESTS =
  'reviewRequests(first: 10) { nodes { requestedReviewer { ... on User { login } } } }'

export interface RawIssuePeople {
  author?: { login?: string } | null
  assignees?: { nodes: Array<{ login?: string } | null> } | null
}

export interface RawPrPeople {
  reviewRequests?: {
    nodes: Array<{ requestedReviewer?: { login?: string } | null } | null>
  } | null
}

type CardPeople = Pick<BoardCard, 'assignees' | 'author' | 'reviewRequests'>

/** Los logins, sin repetir y en el orden en que vienen; vacíos y nulos afuera. */
function logins(values: Array<string | undefined>): string[] {
  return [...new Set(values.filter((login): login is string => Boolean(login)))]
}

/**
 * Los campos de personas de una card, sólo los que tienen algo: una card sin asignados no lleva
 * `assignees`, como una sin PR no lleva `pr`.
 */
export function cardPeople(issue: RawIssuePeople, pr?: RawPrPeople): CardPeople {
  const assignees = logins((issue.assignees?.nodes ?? []).map((node) => node?.login))
  const author = issue.author?.login
  const reviewRequests = logins(
    (pr?.reviewRequests?.nodes ?? []).map((node) => node?.requestedReviewer?.login),
  )
  return {
    ...(assignees.length > 0 ? { assignees } : {}),
    ...(author ? { author } : {}),
    ...(reviewRequests.length > 0 ? { reviewRequests } : {}),
  }
}

/**
 * Por qué una card es de `login` (sin distinguir mayúsculas, como GitHub): asignada, la abrió, o su
 * PR le pidió review. Vacío si no es suya.
 */
export function relationsOf(card: CardPeople, login: string): InboxRelation[] {
  const who = login.toLowerCase()
  const has = (logins: string[] | undefined) => logins?.some((l) => l.toLowerCase() === who)
  return [
    ...(has(card.assignees) ? (['assignee'] as const) : []),
    ...(card.author?.toLowerCase() === who ? (['author'] as const) : []),
    ...(has(card.reviewRequests) ? (['reviewer'] as const) : []),
  ]
}
