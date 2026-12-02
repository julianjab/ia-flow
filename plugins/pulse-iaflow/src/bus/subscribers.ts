/**
 * Los suscriptores de `control.sock` y el reparto: cada evento le llega a cada suscriptor cuyo
 * filtro lo acepta. Uno con nombre tiene cursor (`ack`) y, con `since: "cursor"`, recibe al volver
 * lo que se perdió. Mismo contrato que pulse-githubd y pulse-slackd.
 */
import type { Envelope } from './envelope.js'
import { type Filter, matches } from './filter.js'

export type Subscriber = {
  id: number
  name: string
  named: boolean
  filter: Filter
  since: number
  delivered: number
  send: (line: string) => boolean
}

export type SubscriberInfo = Pick<Subscriber, 'id' | 'name' | 'filter' | 'since' | 'delivered'>

const NAME = /^[a-z0-9][a-z0-9_-]{0,39}$/

export class Subscribers {
  private next = 0
  private readonly list: Subscriber[] = []

  add(
    name: string | undefined,
    filter: Filter,
    send: Subscriber['send'],
    now = Date.now(),
  ): Subscriber {
    if (name !== undefined && !NAME.test(name))
      throw Object.assign(new Error('name: [a-z0-9_-], hasta 40'), { code: 'bad_name' })
    if (name !== undefined && this.list.some((s) => s.named && s.name === name))
      throw Object.assign(new Error(`${name} ya está suscrito`), { code: 'name_taken' })
    const id = ++this.next
    const s: Subscriber = {
      id,
      name: name ?? `watch-${id}`,
      named: name !== undefined,
      filter,
      since: now,
      delivered: 0,
      send,
    }
    this.list.push(s)
    return s
  }

  get(id: number): Subscriber | undefined {
    return this.list.find((s) => s.id === id)
  }

  remove(id: number): boolean {
    const i = this.list.findIndex((s) => s.id === id)
    if (i < 0) return false
    this.list.splice(i, 1)
    return true
  }

  /** Lo manda a cada uno que lo pidió; devuelve a quiénes, por nombre. */
  deliver(env: Envelope): string[] {
    const to: string[] = []
    for (const s of [...this.list]) {
      if (!matches(s.filter, env)) continue
      if (this.sendTo(s, env)) to.push(s.name)
    }
    return to
  }

  sendTo(s: Subscriber, env: Envelope): boolean {
    if (!s.send(JSON.stringify({ event: 'envelope', subscription: s.id, ...env }))) {
      this.remove(s.id)
      return false
    }
    s.delivered++
    return true
  }

  info(): SubscriberInfo[] {
    return this.list.map(({ id, name, filter, since, delivered }) => ({
      id,
      name,
      filter,
      since,
      delivered,
    }))
  }
}
