/**
 * El CI del head del PR de una card, en la misma query que ya lee el board: el `statusCheckRollup`
 * del último commit del PR. Sin llamadas extra por card: va como un campo más de cada PR que la
 * query ya pide (`closedByPullRequestsReferences`, `linkedBranches`).
 */
import type { BoardCi } from '@ia-flow/github-tools'

/** Los campos a sumar a un nodo `PullRequest` de la query del board. */
export const PR_CI = 'commits(last: 1) { nodes { commit { statusCheckRollup { state } } } }'

/** Un PR de la query del board, con lo que pide `PR_CI`. */
export interface RawPrCi {
  commits?: {
    nodes?: Array<{ commit?: { statusCheckRollup?: { state?: string } | null } | null } | null>
  } | null
}

/** `StatusState` de GitHub → lo que decide la bandeja. Sin rollup (el head no tiene checks ni
 *  statuses), `undefined`: no hay nada que esperar. `EXPECTED` es un status requerido que todavía
 *  no llegó: pendiente. */
export function prCi(pr: RawPrCi | undefined): BoardCi | undefined {
  const state = pr?.commits?.nodes?.at(-1)?.commit?.statusCheckRollup?.state
  switch (state) {
    case undefined:
      return undefined
    case 'SUCCESS':
      return 'success'
    case 'PENDING':
    case 'EXPECTED':
      return 'pending'
    default:
      return 'failure'
  }
}
