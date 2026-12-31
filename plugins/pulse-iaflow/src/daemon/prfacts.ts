/**
 * Lo del PR que decide si se pregunta el merge (`pulse/merge.ts`) y lo acompaña: su commit, el CI y los reviews. El
 * runner no lo publica, así que se lee con el `gh` de Julián (sólo lectura), todo en un pedido para que sea del mismo
 * momento, y se guarda 5 minutos.
 */

import type { PrFacts } from '../pulse/merge.js'
import type { Exec } from '../runner/token.js'
import { GhCache, ghQuery } from './ghcache.js'

const QUERY = `query($owner:String!,$name:String!,$number:Int!){viewer{login} repository(owner:$owner,name:$name){pullRequest(number:$number){
state headRefOid additions deletions changedFiles author{login}
reviewRequests(first:100){nodes{requestedReviewer{... on User{login}}}}
latestOpinionatedReviews(first:100){nodes{state author{__typename login} commit{oid}}}
commits(last:1){nodes{commit{statusCheckRollup{state contexts(first:100){totalCount nodes{... on CheckRun{conclusion} ... on StatusContext{state}}}}}}}}}}`

const same = (a: unknown, b: unknown) =>
  typeof a === 'string' && typeof b === 'string' && a.toLowerCase() === b.toLowerCase()

/**
 * `data` de la consulta. `bots`: las cuentas automáticas que GitHub da como personas (`review_bots`); sus aprobaciones
 * no cuentan, como las de un bot ni la de quien abrió el PR. Quien pide cambios cuenta siempre, también un bot.
 */
export function parsePr(data: any, bots: string[] = []): PrFacts | undefined {
  const pr = data?.repository?.pullRequest
  if (!pr || typeof pr.state !== 'string' || typeof pr.headRefOid !== 'string') return undefined
  // el último de cada uno que aprueba o pide cambios: un comentario no lo cambia
  const reviews: any[] = pr.latestOpinionatedReviews?.nodes ?? []
  const by = (r: any): string => r?.author?.login ?? '?'
  const person = (r: any) =>
    r?.author?.__typename === 'User' &&
    !same(by(r), pr.author?.login) &&
    !bots.some((b) => same(b, by(r)))
  const rollup = pr.commits?.nodes?.[0]?.commit?.statusCheckRollup
  const total = rollup?.contexts?.totalCount ?? 0
  const passed = (rollup?.contexts?.nodes ?? []).filter((c: any) =>
    ['SUCCESS', 'NEUTRAL', 'SKIPPED'].includes(c?.conclusion ?? c?.state),
  ).length
  const approved = reviews.filter((r) => r?.state === 'APPROVED' && person(r))
  // de un commit anterior (o de uno que ya no existe): cuenta para preguntar, y la pregunta lo dice
  const old = approved.filter((r) => r.commit?.oid !== pr.headRefOid).map(by)
  const changes = reviews.filter((r) => r?.state === 'CHANGES_REQUESTED').map(by)
  const mine = (pr.reviewRequests?.nodes ?? []).some((n: any) =>
    same(n?.requestedReviewer?.login, data.viewer?.login),
  )
  return {
    state: pr.state,
    head: pr.headRefOid,
    // con más de 100 no se cuentan todos: manda el resumen de GitHub
    ...(total ? { checks: { passed: rollup.state === 'SUCCESS' ? total : passed, total } } : {}),
    approvals: approved.length,
    ...(old.length ? { approvals_old: old } : {}),
    ...(changes.length ? { changes_requested: changes } : {}),
    ...(mine ? { review_mine: true } : {}),
    ...(typeof pr.additions === 'number' ? { additions: pr.additions } : {}),
    ...(typeof pr.deletions === 'number' ? { deletions: pr.deletions } : {}),
    ...(typeof pr.changedFiles === 'number' ? { files: pr.changedFiles } : {}),
  }
}

export class PrFactsCache extends GhCache<PrFacts> {
  constructor(run: Exec, prOf: (ref: string) => number | undefined, bots: string[] = []) {
    super(async (ref) => {
      // el PR del repo del issue: es el que mergea el runner
      const pr = prOf(ref)
      return pr ? parsePr(await ghQuery(run, QUERY, ref, pr), bots) : undefined
    })
  }
}
