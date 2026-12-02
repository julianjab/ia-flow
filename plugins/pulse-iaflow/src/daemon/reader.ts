/**
 * Leer el runner y armar el `Snapshot`: los hechos (`/api/tasks`), la bandeja (`/api/inbox`), el
 * detalle de las cards que se ven (ejecuciones, costo, el PRD), sus épicas y, de las quietas, el
 * «¿por qué no corrió?» (`/api/explain`). Una lectura entera al arrancar y al volver tras >10 min;
 * después, sólo el detalle de las cards que el stream dice que cambiaron.
 */
import type { EpicDetail, Inbox, TaskDetail, Tasks } from '@ia-flow/shared'

import type { Config } from '../config.js'
import { ballOf, buildCards, type Card } from '../model/cards.js'
import { explainSentence, type Snapshot } from '../model/snapshot.js'
import type { RunnerClient } from '../runner/client.js'

const CONCURRENCY = 4

async function pool<T>(items: T[], fn: (t: T) => Promise<void>): Promise<void> {
  const queue = [...items]
  await Promise.all(
    Array.from({ length: Math.min(CONCURRENCY, queue.length) }, async () => {
      for (let item = queue.shift(); item !== undefined; item = queue.shift()) await fn(item)
    }),
  )
}

export class Reader {
  readonly details = new Map<string, TaskDetail>()
  readonly epics = new Map<string, EpicDetail>()
  readonly explains = new Map<string, string>()
  private version: string | undefined

  constructor(
    private readonly client: RunnerClient,
    private readonly cfg: Config,
    private readonly log: (msg: string) => void,
  ) {}

  /** Vuelve a cargar lo que había en el cache (al arrancar, antes de la primera lectura). */
  seed(snap: Snapshot): void {
    this.version = snap.runner.version
    for (const [ref, e] of Object.entries(snap.epics)) this.epics.set(ref, e)
    for (const [ref, s] of Object.entries(snap.explains)) this.explains.set(ref, s)
  }

  /**
   * Una lectura. `refs`: sólo esos detalles (lo que avisó el stream); sin `refs`, todos los de las
   * cards que se ven. Devuelve las cards nuevas; lanza si el runner no contesta.
   */
  async read(
    refs?: string[],
  ): Promise<{ cards: Card[]; tasks: Tasks; inbox: Inbox | null; version?: string }> {
    if (!refs || !this.version) {
      try {
        this.version = (await this.client.info()).version
      } catch (err) {
        this.log(`GET /api/runner: ${(err as Error).message}`)
      }
    }
    const [tasks, inbox] = await Promise.all([
      this.client.tasks(),
      this.client.inbox().catch((err) => {
        this.log(`GET /api/inbox: ${(err as Error).message}`)
        return null
      }),
    ])
    const open = new Set(tasks.tasks.map((t) => t.ref))
    for (const ref of [...this.details.keys()]) if (!open.has(ref)) this.details.delete(ref)
    const visible = tasks.tasks
      .filter((t) => t.item.status && this.cfg.stages.includes(t.item.status))
      .map((t) => t.ref)
    const want = refs ? visible.filter((r) => refs.includes(r) || !this.details.has(r)) : visible
    await pool(want, async (ref) => {
      try {
        this.details.set(ref, await this.client.task(ref))
      } catch (err) {
        this.log(`detalle de ${ref}: ${(err as Error).message}`)
      }
    })
    const cards = buildCards(tasks, inbox, this.details)
    await this.readEpics(cards, !refs)
    await this.readExplains(cards, refs)
    return { cards, tasks, inbox, version: this.version }
  }

  private async readEpics(cards: Card[], all: boolean): Promise<void> {
    const refs = [...new Set(cards.map((c) => c.epic?.ref).filter((r): r is string => !!r))]
    for (const ref of [...this.epics.keys()]) if (!refs.includes(ref)) this.epics.delete(ref)
    await pool(
      refs.filter((r) => all || !this.epics.has(r)),
      async (ref) => {
        try {
          this.epics.set(ref, await this.client.epic(ref))
        } catch (err) {
          this.log(`épica ${ref}: ${(err as Error).message}`)
        }
      },
    )
  }

  /** El «¿por qué no corrió?» de las quietas: las que esperan a alguien o a nadie. */
  private async readExplains(cards: Card[], refs?: string[]): Promise<void> {
    const still = cards.filter((c) => {
      const who = ballOf(c).who
      return (
        (who === 'nobody' || who === 'you' || who === 'idle') &&
        c.status &&
        this.cfg.stages.includes(c.status)
      )
    })
    const keep = new Set(still.map((c) => c.ref))
    for (const ref of [...this.explains.keys()]) if (!keep.has(ref)) this.explains.delete(ref)
    await pool(
      still.filter((c) => !refs || refs.includes(c.ref) || !this.explains.has(c.ref)),
      async (c) => {
        const result = await this.client.explain(c.ref).catch(() => null)
        const sentence = explainSentence(c.why, result)
        if (sentence) this.explains.set(c.ref, sentence)
      },
    )
  }
}
