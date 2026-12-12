/**
 * El registro de lo que el runner escribió en GitHub: cada escritura aceptada de su `GithubClient`
 * anota `(objeto, ts)`, y cada delivery lleva `edad_escritura_runner`, los segundos desde la
 * última escritura del runner sobre su objeto. Con eso «No es eco» separa el eco (el bot, recién)
 * de un evento del bot que no causó una escritura de ahora.
 *
 * Un objeto es un issue o PR (`owner/repo#n`) o un nodo de GraphQL (`node:<id>`: un item del
 * board). Lo que el agente escribe con `gh` en bash no pasa por acá: es un límite conocido.
 */
import type { GithubWrite } from '@ia-flow/github-api'

/** Cuántos objetos se recuerdan: el más viejo sale primero. */
const MAX_OBJECTS = 5000

const ISSUE_PATH = /\/repos\/([^/]+\/[^/]+)\/(?:issues|pulls)\/(\d+)(?:\/|$)/
/** Las variables de una mutation que nombran el objeto que cambia. */
const NODE_VARIABLES = /^(itemId|contentId|issueId|pullRequestId|labelableId|subjectId)$/

/** Los objetos que tocó una escritura. Una que no nombra ninguno (crear un issue) no anota nada. */
export function writtenObjects(write: GithubWrite): string[] {
  const objects: string[] = []
  const issue = ISSUE_PATH.exec(write.path)
  if (issue) objects.push(`${issue[1]}#${issue[2]}`)
  for (const [key, value] of Object.entries(write.variables ?? {})) {
    if (NODE_VARIABLES.test(key) && typeof value === 'string') objects.push(`node:${value}`)
  }
  return objects
}

type Payload = Record<string, Record<string, unknown> | undefined>

/** Los objetos de un delivery, con las mismas claves que `writtenObjects`. */
export function deliveryObjects(payload: Record<string, unknown>): string[] {
  const raw = payload as Payload
  const objects: string[] = []
  const repo = raw.repository?.full_name
  const subject = raw.issue ?? raw.pull_request
  if (typeof repo === 'string' && typeof subject?.number === 'number') {
    objects.push(`${repo}#${subject.number}`)
  }
  for (const node of [
    subject?.node_id,
    raw.projects_v2_item?.node_id,
    raw.projects_v2_item?.content_node_id,
  ]) {
    if (typeof node === 'string') objects.push(`node:${node}`)
  }
  return objects
}

export class RunnerWrites {
  private readonly last = new Map<string, number>()

  constructor(private readonly now: () => number = Date.now) {}

  /** El `onWrite` del `GithubClient` del runner. */
  readonly record = (write: GithubWrite): void => {
    const at = this.now()
    for (const object of writtenObjects(write)) {
      // Al final del orden de inserción: el primero es siempre el más viejo.
      this.last.delete(object)
      this.last.set(object, at)
    }
    while (this.last.size > MAX_OBJECTS) this.last.delete(this.last.keys().next().value as string)
  }

  /** Los segundos desde la última escritura sobre alguno de `objects`; `undefined` si nunca. */
  ageOf(objects: readonly string[]): number | undefined {
    const times = objects.flatMap((object) => {
      const at = this.last.get(object)
      return at === undefined ? [] : [at]
    })
    if (times.length === 0) return undefined
    return Math.max(0, Math.floor((this.now() - Math.max(...times)) / 1000))
  }
}
