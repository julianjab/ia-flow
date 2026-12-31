/**
 * Pedirle review del PR de la tarea a personas, como PASO de una pipeline (la ruta de un gate que
 * ya aprobó): GitHub les avisa (web, mail, GitHub Mobile) y el pedido se retira solo cuando
 * revisan. Quién recibe el pedido lo fija la configuración del deploy, no el modelo. El autor del
 * PR se saca de la lista antes de pedir (GitHub no deja pedirle review y rechazaría el pedido
 * entero): se lee del PR mismo, no del evento.
 */
import { Action, type PipelineExecutionContext } from '@ia-flow/agent-engine'
import type { GithubClient } from '@ia-flow/github-api'
import { z } from 'zod'
import { prFrom } from './pr-ref.js'

/** GitHub no deja pedirle review al autor del PR, y si uno de los logins lo es rechaza el pedido
 *  ENTERO (los demás tampoco quedan pedidos). El autor ya se filtra antes del pedido: esto sólo
 *  cubre la carrera de que el autor cambie entre la lectura del PR y el pedido. */
const AUTHOR = /422[\s\S]*review cannot be requested from pull request author/i

export const RequestPrReviewersInput = z.strictObject({
  reviewers: z
    .array(z.string().min(1))
    .describe('Los logins de GitHub a los que se les pide review (sin ninguno, no se pide)'),
})
export type RequestPrReviewersInput = z.infer<typeof RequestPrReviewersInput>

const mention = (logins: string[]) => logins.map((login) => `@${login}`).join(', ')

export class RequestPrReviewersAction extends Action<typeof RequestPrReviewersInput> {
  readonly description = 'Pide review del PR de la tarea a los logins de GitHub dados.'
  readonly input = RequestPrReviewersInput

  constructor(private readonly client: GithubClient) {
    super({ id: 'request_pr_reviewers' })
  }

  async execute(input: RequestPrReviewersInput, ctx: PipelineExecutionContext): Promise<string> {
    const pr = prFrom(ctx)
    // Sin revisores configurados (`vars.reviewers: []`) no hay a quién pedirle: el paso termina
    // y lo dice, en vez de fallar o quedar esperando.
    if (input.reviewers.length === 0) {
      return `Review del PR #${pr.number} sin pedir: no hay revisores configurados`
    }
    const current = await this.client.requestJson<{ user?: { login?: string } | null }>(
      `/repos/${pr.owner}/${pr.repo}/pulls/${pr.number}`,
    )
    // Sin autor en la respuesta no se filtra nada: el 422 queda como red de seguridad.
    const author = current.user?.login?.toLowerCase()
    const isAuthor = (login: string) => author !== undefined && login.toLowerCase() === author
    const reviewers = input.reviewers.filter((login) => !isAuthor(login))
    const skipped = input.reviewers.filter(isAuthor)
    if (reviewers.length === 0) {
      return `Review del PR #${pr.number} sin pedir: ${mention(skipped)} es el autor del PR y no queda nadie más a quien pedírsela`
    }
    const who = mention(reviewers)
    try {
      await this.client.requestJson(
        `/repos/${pr.owner}/${pr.repo}/pulls/${pr.number}/requested_reviewers`,
        { method: 'POST', body: JSON.stringify({ reviewers }) },
      )
    } catch (err) {
      if (!AUTHOR.test(err instanceof Error ? err.message : String(err))) throw err
      return `Review del PR #${pr.number} sin pedir: ${who} incluye al autor del PR`
    }
    return skipped.length
      ? `Review del PR #${pr.number} pedida a ${who} (sin pedir a ${mention(skipped)}: es el autor del PR)`
      : `Review del PR #${pr.number} pedida a ${who}`
  }
}
