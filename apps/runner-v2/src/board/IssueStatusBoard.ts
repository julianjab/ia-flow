import type { GithubClient } from '@ia-flow/github-api'
import type { BoardCard } from '@ia-flow/github-tools'
import { type Location, locate, parseGithubIssuePayload } from '@ia-flow/github-webhook'
import { createLogger } from '@ia-flow/telemetry'
import type { RawDelivery } from './Board.js'
import { IssueStatusFields } from './IssueStatusFields.js'
import { IssuesBoard, type IssuesBoardOptions, type IssueWriter } from './IssuesBoard.js'
import { statusLabel, statusOfLabel, statusOfLabels } from './labelScheme.js'
import {
  columnOfIssue,
  columnsOf,
  type NativeStatusScheme,
  nativeStatusOf,
  sharesStatus,
  statusName,
} from './nativeStatus.js'

export interface IssueStatusBoardOptions extends IssuesBoardOptions {
  statuses: string[]
  /** Columna → Status nativo del issue (`Todo`, `In progress`, …). */
  statusMap: Record<string, string>
}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

/**
 * El board de issues cuya columna vive en el Status nativo del issue («repository boards» de
 * GitHub, public preview), no en un label. Es `IssuesBoard` con otra fuente de columna; el resto
 * (qué issues son cards, `blocked`, `Task Type`, la marca Working) es igual.
 *
 *  - la columna = el Status del issue mapeado con `statusMap`; un Status fuera del mapa, ninguna;
 *  - si varias columnas comparten el Status (Refine, Build → `In progress`), la dice el label de
 *    columna (`status:build`), que tiene que ser de una de ellas; sin él, ninguna (ambigua);
 *  - el cambio llega por `issues.status_changed` (con el Status en `status`) o, entre columnas del
 *    mismo Status —que en GitHub no cambia nada—, por el `issues.labeled` del label de columna.
 */
export class IssueStatusBoard extends IssuesBoard {
  override readonly kind = 'issue-status' as const
  private readonly native: NativeStatusScheme
  private readonly ambiguous = new Set<string>()
  private readonly statusLog = createLogger('runner.issue-status-board')

  constructor(projectId: string, client: GithubClient, options: IssueStatusBoardOptions) {
    super(projectId, client, options)
    this.native = { ...this.scheme, statusMap: options.statusMap }
  }

  override describe(): string {
    return `Status de los issues de ${this.repos.map((repo) => `${repo.owner}/${repo.repo}`).join(', ')}`
  }

  protected override writerWith(client: GithubClient): IssueWriter {
    return new IssueStatusFields(client, this.native)
  }

  protected override readsNativeStatus(): boolean {
    return true
  }

  protected override columnOf(labels: string[], nativeStatus: string | undefined, ref: string) {
    const read = columnOfIssue(nativeStatus, labels, this.native)
    if (read.ambiguous && !this.ambiguous.has(ref)) {
      // Una vez por card: la bandeja relee cada minuto.
      this.ambiguous.add(ref)
      this.statusLog.warn(
        `${ref}: el Status "${nativeStatus}" es de varias columnas (${this.sharing(nativeStatus)}) y el issue no tiene el label de ninguna — queda sin columna`,
      )
    }
    if (read.column) this.ambiguous.delete(ref)
    return read.column
  }

  protected override locateEvent(type: string, raw: Record<string, unknown>): Location {
    if (type !== 'issues') return super.locateEvent(type, raw)
    if (raw.action === 'status_changed') return this.statusChanged(raw)
    const label = (raw.label as { name?: unknown } | undefined)?.name
    const column = typeof label === 'string' ? statusOfLabel(label, this.scheme) : undefined
    if (!column) return super.locateEvent(type, raw)
    return this.columnLabel(raw, label as string, column)
  }

  /** "La card llegó a `column`": el `status_changed` de su Status o, si lo comparte, el label. */
  override statusChange(card: BoardCard, column: string, sender: string): RawDelivery {
    const native = nativeStatusOf(column, this.native)
    if (!native) throw new Error(`"${column}" no es una columna de ${this.projectId}`)
    const delivery = super.statusChange(card, column, sender)
    const payload = delivery.payload
    const issue = { ...(payload.issue as Record<string, unknown>), status: { name: native } }
    if (sharesStatus(column, this.native)) return { ...delivery, payload: { ...payload, issue } }
    const { label: _label, ...rest } = payload
    return {
      ...delivery,
      payload: { ...rest, action: 'status_changed', status: { name: native }, issue },
    }
  }

  /** `issues.status_changed`: la columna del Status nuevo (por el label, si lo comparten varias). */
  private statusChanged(raw: Record<string, unknown>): Location {
    const parsed = parseGithubIssuePayload(raw)
    if (parsed.isPullRequest) return { skip: 'issues.status_changed de un PR' }
    const issue = raw.issue as { status?: unknown }
    const to = statusName(raw.status) ?? statusName(issue.status)
    const read = columnOfIssue(to, parsed.labels, this.native)
    if (!read.column) {
      return {
        skip: read.ambiguous
          ? `Status "${to}" es de varias columnas (${this.sharing(to)}) y el issue no tiene el label de ninguna`
          : `Status "${to ?? '(ninguno)'}" no es una columna de ${this.projectId}`,
      }
    }
    const changes = raw.changes as { status?: { from?: unknown } } | undefined
    const from = columnOfIssue(statusName(changes?.status?.from), parsed.labels, this.native).column
    if (from && same(from, read.column)) return { skip: `Status sin cambio (${read.column})` }
    return {
      owner: parsed.owner,
      repo: parsed.repo,
      number: parsed.number,
      emit: 'issue.status_changed',
      status: read.column,
      extra: {
        action: 'status_changed',
        ...(from ? { from } : {}),
        to: read.column,
        ...(parsed.sender ? { sender: parsed.sender } : {}),
      },
    }
  }

  /**
   * Un label de columna: es un cambio de columna sólo entre columnas que comparten el Status actual
   * del issue (el movimiento que GitHub no ve). Fuera de eso, la columna la dice el Status y el
   * label no despierta a nadie.
   */
  private columnLabel(raw: Record<string, unknown>, label: string, column: string): Location {
    const location = locate('issues', raw)
    if ('skip' in location) return location
    if (location.emit === 'issue.unlabeled') return { skip: `Status sin cambio (se sacó ${label})` }
    if (location.emit !== 'issue.labeled') return location
    const issue = raw.issue as { status?: unknown; labels?: Array<{ name?: string }> }
    const current = statusName(issue.status)
    const sharing = current ? columnsOf(current, this.native) : []
    if (sharing.length < 2 || !sharing.includes(column)) {
      return {
        skip: `${label} no es de una columna del Status "${current ?? '(ninguno)'}": la columna la dice el Status`,
      }
    }
    // El runner agrega el label nuevo antes de sacar el viejo: el de la columna de antes sigue.
    const others = (issue.labels ?? []).flatMap((own) => {
      const found = own.name ? statusOfLabel(own.name, this.scheme) : undefined
      return found && sharing.includes(found) && !same(found, column) ? [found] : []
    })
    const from = statusOfLabels(
      others.map((name) => statusLabel(name, this.scheme)),
      this.scheme,
    )
    return {
      ...location,
      emit: 'issue.status_changed',
      status: column,
      extra: { ...location.extra, ...(from ? { from } : {}), to: column },
    }
  }

  private sharing(native: string | undefined): string {
    return native ? columnsOf(native, this.native).join(', ') : ''
  }
}
