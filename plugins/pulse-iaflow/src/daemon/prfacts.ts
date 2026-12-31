/**
 * Lo del PR que decide si se pregunta el merge (`pulse/merge.ts`) y lo acompaña: su commit, el CI y los reviews. El
 * runner no lo publica, así que se lee con el `gh` de Julián (sólo lectura), todo en un pedido para que sea del mismo
 * momento, y se guarda 5 minutos.
 */

import { splitRef } from '../model/cards.js'
import type { PrFacts } from '../pulse/merge.js'
import { type Exec, GH_TIMEOUT_MS } from '../runner/token.js'

const TTL = 5 * 60_000
/** Cuánto se espera, tras un fallo, para volver a leer un PR del que no se sabe nada. */
const FAILED_MS = 30_000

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

export class PrFactsCache {
  private readonly cache = new Map<string, { at: number; facts: PrFacts }>()
  /** Cuándo falló la última lectura de cada uno. */
  private readonly failed = new Map<string, number>()

  constructor(
    private readonly run: Exec,
    private readonly prOf: (ref: string) => number | undefined,
    private readonly bots: string[] = [],
  ) {}

  /** Lo del PR de `ref`, o `undefined` si no se pudo leer; con `fresh`, sin la caché (T661). */
  async get(ref: string, now = Date.now(), fresh = false): Promise<PrFacts | undefined> {
    const hit = this.cache.get(ref)
    if (hit && !fresh && now - hit.at < TTL) return hit.facts
    const failed = this.failed.get(ref)
    if (!fresh && failed !== undefined && now - failed < FAILED_MS) return undefined
    const facts = await this.read(ref)
    if (facts) {
      this.cache.set(ref, { at: now, facts })
      this.failed.delete(ref)
    } else this.failed.set(ref, now)
    return facts
  }

  private async read(ref: string): Promise<PrFacts | undefined> {
    const pr = this.prOf(ref)
    if (!pr) return undefined
    // el PR del repo del issue: es el que mergea el runner
    const [owner, name] = splitRef(ref).repo.split('/')
    const out = await this.run(
      [
        'gh',
        'api',
        'graphql',
        '-f',
        `query=${QUERY}`,
        '-f',
        `owner=${owner}`,
        '-f',
        `name=${name}`,
        '-F',
        `number=${pr}`,
      ],
      GH_TIMEOUT_MS,
    )
    if (out.code !== 0) return undefined
    try {
      return parsePr(JSON.parse(out.stdout)?.data, this.bots)
    } catch {
      return undefined
    }
  }
}
