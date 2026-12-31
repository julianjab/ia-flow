/**
 * El PRD de una card: es el cuerpo de su issue. El runner no lo publica (el `description` del contrato no lo manda), así
 * que se lee con el `gh` de Julián. Lo escriben otros: va en la pregunta, nunca en lo que lee quien decide la acción.
 */
import { splitRef } from '../model/cards.js'
import { type Prd, prdOf } from '../pulse/prd.js'
import type { Exec } from '../runner/token.js'
import { GhCache, ghQuery } from './ghcache.js'

const QUERY = `query($owner:String!,$name:String!,$number:Int!){repository(owner:$owner,name:$name){issue(number:$number){body}}}`

export class PrdCache extends GhCache<Prd> {
  constructor(run: Exec) {
    super(async (ref) => {
      const { number } = splitRef(ref)
      const data = number ? await ghQuery(run, QUERY, ref, number) : undefined
      const body = data?.repository?.issue?.body
      return typeof body === 'string' ? prdOf(body) : undefined
    })
  }
}
