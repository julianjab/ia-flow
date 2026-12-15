import type { GithubClient } from '@ia-flow/github-api'
import { type BoardWriter, type IssueRef, issuePath } from '@ia-flow/github-tools'
import { IssueLabelFields } from './IssueLabelFields.js'
import { isStatusField, labelsOfField } from './labelScheme.js'
import { type NativeStatusScheme, nativeStatusOf, sharesStatus } from './nativeStatus.js'

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

/**
 * Escribe los campos de la card de un issue del board `kind: issue-status`. La columna va al Status
 * nativo del issue (`PATCH … { status }`); si la columna comparte ese Status con otras, además a su
 * label (`status:build`), que es lo que las distingue. Los demás campos (`Task Type`, `Working`)
 * siguen siendo labels, como en `kind: issues`.
 *
 * El orden importa por los webhooks. A una columna de Status compartido, el label va ANTES que el
 * Status: el `status_changed` que manda GitHub ya trae el label y dice la columna (si el Status no
 * cambia, el que la dice es el `labeled`). A una de Status único, el Status primero y después se
 * sacan los labels de columna que hayan quedado (ya no dicen nada).
 */
export class IssueStatusFields implements BoardWriter {
  private readonly labels: IssueLabelFields

  constructor(
    private readonly client: GithubClient,
    private readonly scheme: NativeStatusScheme,
  ) {
    this.labels = new IssueLabelFields(client, scheme)
  }

  read(issue: IssueRef): ReturnType<IssueLabelFields['read']> {
    return this.labels.read(issue)
  }

  async setFields(
    issue: IssueRef,
    set: Record<string, string>,
    clear: string[] = [],
  ): Promise<void> {
    const field = Object.keys(set).find(isStatusField)
    if (field === undefined) return this.labels.setFields(issue, set, clear)
    const value = set[field] as string
    const column = this.scheme.statuses.find((candidate) => same(candidate, value))
    const native = column ? nativeStatusOf(column, this.scheme) : undefined
    if (!column || !native) {
      throw new Error(
        `update_issue: "${value}" no es una opción de "Status" — opciones: ${this.scheme.statuses.join(', ')}`,
      )
    }
    const rest = Object.fromEntries(Object.entries(set).filter(([name]) => name !== field))
    const current = await this.labels.read(issue)
    const moves = !current.status || !same(current.status, native)

    if (sharesStatus(column, this.scheme)) {
      await this.labels.setFields(issue, { ...rest, Status: column }, clear)
      if (moves) await this.patchStatus(issue, native)
      return
    }
    if (moves) await this.patchStatus(issue, native)
    const stale = labelsOfField(current.labels, 'Status', this.scheme).length > 0
    if (Object.keys(rest).length > 0 || clear.length > 0 || stale) {
      await this.labels.setFields(issue, rest, [...clear, 'Status'])
    }
  }

  private async patchStatus(issue: IssueRef, status: string): Promise<void> {
    await this.client.requestJson(issuePath(issue.owner, issue.repo, issue.number), {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    })
  }
}
