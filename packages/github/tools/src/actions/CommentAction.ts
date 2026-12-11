import { Action, type PipelineExecutionContext } from '@ia-flow/agent-engine'
import type { GithubClient } from '@ia-flow/github-api'
import { z } from 'zod'
import { issuePath } from '../shared.js'
import { type IssueRefResolver, issueFromPayload } from './issueRef.js'

export const CommentInput = z.strictObject({
  body: z.string().min(1).describe('El texto del comentario, en markdown'),
})
export type CommentInput = z.infer<typeof CommentInput>

/** Marca de un comentario libre del runner: como la del reporte, deja que un `when` lo distinga
 *  de uno humano (`<!-- ia-flow:`). */
export const COMMENT_MARKER = '<!-- ia-flow:comment -->'

export interface CommentActionOptions {
  client: GithubClient
  issue?: IssueRefResolver
}

/**
 * Un comentario con el texto tal cual en el issue (o PR) del evento, sin encabezado ni formato de
 * reporte. Lo que arma una pipeline del lienzo («→ comentar "pong"»). Sirve sobre un crudo de
 * GitHub sin task: el issue sale de `issueFromPayload`.
 */
export class CommentAction extends Action<typeof CommentInput> {
  readonly description = 'Comenta en el issue o PR del evento.'
  readonly input = CommentInput
  private readonly client: GithubClient
  private readonly resolveIssue: IssueRefResolver

  constructor(options: CommentActionOptions) {
    super({ id: 'comment' })
    this.client = options.client
    this.resolveIssue = options.issue ?? issueFromPayload
  }

  async execute(input: CommentInput, ctx: PipelineExecutionContext): Promise<string> {
    const issue = this.resolveIssue(ctx)
    const comment = await this.client.requestJson<{ html_url: string }>(
      issuePath(issue.owner, issue.repo, issue.number, '/comments'),
      { method: 'POST', body: JSON.stringify({ body: `${input.body}\n\n${COMMENT_MARKER}` }) },
    )
    return `Comentario publicado: ${comment.html_url}`
  }
}
