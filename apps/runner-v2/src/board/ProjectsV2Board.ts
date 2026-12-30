import type { GithubClient } from '@ia-flow/github-api'
import {
  type BoardAdder,
  type BoardCard,
  type BoardMeta,
  type BoardWriter,
  ProjectsV2Adder,
  ProjectsV2Fields,
} from '@ia-flow/github-tools'
import { locate } from '@ia-flow/github-webhook'
import type { BoardReader } from '../inbox/BoardReader.js'
import { type ClosedCard, ClosedCardsReader } from '../inbox/ClosedCards.js'
import { statusChangeWebhook } from '../inbox/statusChangeWebhook.js'
import type { Board, BoardRef, EventLocator, RawDelivery } from './Board.js'
import { withBuiltBlockers } from './stacking.js'

/**
 * El board de un GitHub Project v2: el estado es el campo `Status` de la card (y los demás campos
 * single-select, como `Task Type` o la marca "Working"). Envuelve lo que el runner ya tenía —la
 * lectura de la bandeja, la escritura de campos, el agregado de issues— sin cambiar nada de eso.
 *
 * Es el único que recibe `projects_v2_item`: GitHub no lo emite para un Project de una cuenta
 * personal, así que ahí no llegan cambios de columna (ver `IssuesBoard`).
 */
export class ProjectsV2Board implements Board {
  readonly kind = 'projects-v2' as const
  private readonly fields: ProjectsV2Fields
  private readonly adder: ProjectsV2Adder
  private readonly closedReader: ClosedCardsReader

  constructor(
    readonly projectId: string,
    readonly ref: BoardRef,
    private readonly client: GithubClient,
    private readonly reader: BoardReader,
    /** `stacking.label` del proyecto: sus cards no cuentan los blockers con PR abierto. */
    private readonly stackingLabel?: string,
  ) {
    this.fields = new ProjectsV2Fields(client, ref)
    this.adder = new ProjectsV2Adder(client, ref)
    this.closedReader = new ClosedCardsReader(client)
  }

  describe(): string {
    return `${this.ref.owner}#${this.ref.number}`
  }

  private get spec() {
    return {
      projectId: this.projectId,
      board: this.ref,
      ...(this.stackingLabel ? { stacking: true } : {}),
    }
  }

  async cards(): Promise<BoardCard[]> {
    return withBuiltBlockers(await this.reader.cards(this.spec), this.stackingLabel)
  }

  async card(ref: string): Promise<BoardCard | undefined> {
    const card = await this.reader.card(this.spec, ref)
    if (!card || !this.stackingLabel || !card.labels.includes(this.stackingLabel)) return card
    // Con stacking, un blocker con PR abierto no frena: hay que leer cada blocker.
    const blockers = await Promise.all(
      card.blockedBy.map((blocker) => this.reader.card(this.spec, blocker)),
    )
    const found = blockers.filter((blocker) => blocker !== undefined)
    return withBuiltBlockers([card, ...found], this.stackingLabel)[0]
  }

  meta(): Promise<BoardMeta> {
    return this.reader.meta({ projectId: this.projectId, board: this.ref })
  }

  closed(): Promise<ClosedCard[]> {
    return this.closedReader.closed({ projectId: this.projectId, board: this.ref })
  }

  invalidate(): void {
    this.reader.invalidate()
  }

  setFields(...args: Parameters<BoardWriter['setFields']>): Promise<void> {
    return this.fields.setFields(...args)
  }

  addIssue(issueNodeId: string): Promise<{ itemId?: string; status?: string }> {
    return this.adder.addIssue(issueNodeId)
  }

  /** El mapeo de siempre: `projects_v2_item` ya es un cambio de columna. */
  readonly locate: EventLocator = (type, raw) => locate(type, raw)

  statusChange(card: BoardCard, status: string, sender: string): RawDelivery {
    if (!card.itemId) throw new Error(`${card.ref} no está en el board`)
    return statusChangeWebhook({ itemId: card.itemId, status, sender })
  }

  writerFor(client: GithubClient): BoardWriter {
    return client === this.client ? this.fields : new ProjectsV2Fields(client, this.ref)
  }

  adderFor(client: GithubClient): BoardAdder {
    return client === this.client ? this.adder : new ProjectsV2Adder(client, this.ref)
  }

  /** Un Project v2 acepta issues de cualquier repo. */
  holds(): boolean {
    return true
  }
}
