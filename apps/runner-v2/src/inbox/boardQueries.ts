/**
 * Las queries GraphQL de `BoardReader`. El costo importa: GitHub cobra cada conexión anidada por
 * item del board, así que lo que sólo vale para los PRs (CI y reviewers) va aparte, por id
 * (`prDetailsQuery`).
 */
import { ISSUE_PEOPLE, PR_REVIEW_REQUESTS } from './cardPeople.js'
import { PR_CI } from './prCi.js'

/** Lo que GitHub puede no exponer todavía: si la query lo rechaza, se pide sin eso. */
export interface Optional {
  blockers: boolean
  epic: boolean
  /** `items(query: "is:open")`: GitHub filtra los cerrados de su lado. Un Project con historia
   *  tiene mucho más cerrado que abierto (acme#119: 203 items, 28 abiertos): sin el filtro son
   *  3 páginas pesadas en serie (~4,5 s); con él, una (~0,9 s). */
  openOnly: boolean
}

const ISSUE_REF = 'number state url repository { name owner { login } }'

const PARENT =
  'parent { number title repository { name owner { login } } subIssuesSummary { completed total } }'

const LINKED_PR =
  'linkedBranches(first: 5) { nodes { ref { associatedPullRequests(states: OPEN, first: 1) { nodes { id number url } } } } }'

/** Un item de un Project con lo que muestra su card. */
const itemFields = ({ blockers, epic }: Optional, stacking: boolean) => `id updatedAt isArchived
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
      closedByPullRequestsReferences(first: 5, includeClosedPrs: false) { nodes { id ${ISSUE_REF} } }
      ${stacking ? LINKED_PR : ''}
      ${blockers ? `blockedBy(first: 20) { nodes { ${ISSUE_REF} } }` : ''}
      ${epic ? PARENT : ''}
    }
  }`

/** Una página de las cards de un board. */
export const itemsQuery = (
  optional: Optional,
  stacking: boolean,
) => `query($owner: String!, $number: Int!, $after: String) {
  repositoryOwner(login: $owner) {
    ... on ProjectV2Owner {
      projectV2(number: $number) {
        items(first: 100, after: $after${optional.openOnly ? ', query: "is:open"' : ''}) {
          pageInfo { hasNextPage endCursor }
          nodes { ${itemFields(optional, stacking)} }
        }
      }
    }
  }
}`

/** Los items de UN issue, con su Project: para releer una card sin paginar el board. */
export const issueQuery = (
  optional: Optional,
  stacking: boolean,
) => `query($owner: String!, $repo: String!, $number: Int!) {
  repository(owner: $owner, name: $repo) {
    issue(number: $number) {
      projectItems(first: 20) {
        nodes {
          project { number owner { ... on Organization { login } ... on User { login } } }
          ${itemFields(optional, stacking)}
        }
      }
    }
  }
}`

/** El CI y a quién se le pidió review, de los PRs que las cards muestran. */
export const prDetailsQuery = `query($ids: [ID!]!) {
  nodes(ids: $ids) { ... on PullRequest { id ${PR_CI} ${PR_REVIEW_REQUESTS} } }
}`
