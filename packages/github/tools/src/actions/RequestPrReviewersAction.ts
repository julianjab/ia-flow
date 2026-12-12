/**
 * Pedirle review del PR de la tarea a personas, como PASO de una pipeline (la ruta de un gate que
 * ya aprobó): GitHub les avisa (web, mail, GitHub Mobile) y el pedido se retira solo cuando
 * revisan. Quién recibe el pedido lo fija la configuración del deploy, no el modelo.
 */
import { Action, type PipelineExecutionContext } from '@ia-flow/agent-engine'
import type { GithubClient } from '@ia-flow/github-api'
import { z } from 'zod'
import { prFrom } from './pr-ref.js'

/** GitHub no deja pedirle review al autor del PR, y si uno de los logins lo es rechaza el pedido
 *  ENTERO (los demás tampoco quedan pedidos): no es un error del runner, pero la config no debería
 *  nombrar al autor. */
const AUTHOR = /422[\s\S]*review cannot be requested from pull request author/i

export const RequestPrReviewersInput = z.strictObject({
  reviewers: z
    .array(z.string().min(1))
    .min(1)
    .describe('Los logins de GitHub a los que se les pide review'),
})
export type RequestPrReviewersInput = z.infer<typeof RequestPrReviewersInput>

export class RequestPrReviewersAction extends Action<typeof RequestPrReviewersInput> {
  readonly description = 'Pide review del PR de la tarea a los logins de GitHub dados.'
  readonly input = RequestPrReviewersInput

  constructor(private readonly client: GithubClient) {
    super({ id: 'request_pr_reviewers' })
  }

  async execute(input: RequestPrReviewersInput, ctx: PipelineExecutionContext): Promise<string> {
    const pr = prFrom(ctx)
    const who = input.reviewers.map((login) => `@${login}`).join(', ')
    try {
      await this.client.requestJson(
        `/repos/${pr.owner}/${pr.repo}/pulls/${pr.number}/requested_reviewers`,
        { method: 'POST', body: JSON.stringify({ reviewers: input.reviewers }) },
      )
      return `Review del PR #${pr.number} pedida a ${who}`
    } catch (err) {
      if (!AUTHOR.test(err instanceof Error ? err.message : String(err))) throw err
      return `Review del PR #${pr.number} sin pedir: ${who} incluye al autor del PR`
    }
  }
}
