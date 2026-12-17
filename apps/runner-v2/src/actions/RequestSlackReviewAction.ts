import { Action, type PipelineExecutionContext } from '@ia-flow/agent-engine'
import type { GithubClient } from '@ia-flow/github-api'
import {
  isCancelledCheck,
  isRedCheck,
  latestCheckRuns,
  readSection,
  writeSection,
} from '@ia-flow/github-tools'
import {
  buildSlackReviewMessage,
  mapAssigneesToSlack,
  parseSlackPermalink,
  resolveSlackReviewTarget,
  type SlackClient,
  type SlackReviewConfig,
  type SlackUserDirectory,
  slackReviewBlockedReason,
  threadTsOf,
} from '@ia-flow/slack-api'
import { z } from 'zod'

/** El bloque del body del issue donde queda el link del hilo (`<!-- ia-flow:slack -->`). */
export const SLACK_SECTION = 'slack'

const Input = z.strictObject({
  allowFailedCi: z
    .boolean()
    .optional()
    .describe('Pedir review aunque el CI haya terminado en rojo. Default: no.'),
  reviewedSha: z
    .string()
    .optional()
    .describe(
      'El head que revisó el gate (`{{task.pr.headSha}}` del evento del review): si el PR ya tiene otro, el pedido lo avisa.',
    ),
})

/** El CI del PR todavía corre: no es un fallo del pedido, es "todavía no". Un botón lo devuelve
 *  como 409; en una pipeline, lo evita esperar `task.ci` en verde antes del pedido. */
export class CiRunningError extends Error {
  readonly status = 409
  constructor(
    readonly pr: number,
    readonly running: string[],
  ) {
    super(
      `CI corriendo en el PR #${pr} (${running.join(', ')}); reintentá cuando termine — no es un fallo`,
    )
    this.name = 'CiRunningError'
  }
}

export interface RequestSlackReviewOptions {
  github: GithubClient
  slack: SlackClient
  /** Login de GitHub → usuario de Slack (`slack.users` de runner.yaml): a quién taguear según los
   *  asignados del issue. */
  users?: SlackUserDirectory
  /** Canal, reviewers y textos del proyecto. */
  project: SlackReviewConfig
  /** Los del repo de la task (`owner/repo`), que pisan los del proyecto campo por campo. */
  repo: (owner: string, repo: string) => SlackReviewConfig | undefined
}

interface Task {
  owner: string
  repo: string
  number: number
  branch?: string
  prNumber?: number
}

interface PullRequest {
  number: number
  title: string
  html_url: string
  head: { sha: string }
}

/**
 * `request_slack_review`: taguea a los asignados del issue (los que tienen usuario de Slack en
 * `slack.users`) Y a los reviewers del repo, en el canal del repo, con el PR de la task y —si
 * ya hubo un pedido— contesta DENTRO del mismo hilo (re-review). El link del hilo vive en el
 * bloque `## Slack` del body del issue; `update_issue_body` lo conserva.
 *
 * Todo lo que puede fallar sin efectos (el PR, su CI, el canal, los reviewers) se valida ANTES de
 * publicar; guardar el link después es best-effort — el pedido ya salió.
 */
export class RequestSlackReviewAction extends Action<typeof Input, string> {
  readonly description =
    'Pide review del PR de la task en Slack: taguea a los asignados del issue (según `slack.users` de runner.yaml) y a los reviewers del repo, en el canal del repo; o contesta en el hilo del pedido anterior si ya hubo uno. Falla si no hay un PR abierto o si su CI no terminó (CiRunningError: reintentar) o terminó en rojo o cancelado (salvo `allowFailedCi`, con el que un cancelado pasa y el pedido lo avisa); también avisa un head distinto del que revisó el gate (`reviewedSha`).'
  readonly input = Input

  constructor(private readonly options: RequestSlackReviewOptions) {
    super({ id: 'request_slack_review' })
  }

  async execute(input: z.infer<typeof Input>, ctx: PipelineExecutionContext): Promise<string> {
    const { github, slack } = this.options
    if (!slack.enabled) throw new Error('Slack no está configurado (SLACK_BOT_TOKEN)')
    const task = taskFrom(ctx)
    const pr = await this.pullRequest(task)
    const warning = [
      cancelledCiWarning(await this.assertCi(task, pr, input.allowFailedCi ?? false)),
      movedHeadWarning(input.reviewedSha, pr.head.sha),
    ]
      .filter(Boolean)
      .join('\n')
    const issuePath = `/repos/${task.owner}/${task.repo}/issues/${task.number}`
    const { body, target, channel } = await this.destination(task, issuePath)

    const section = readSection(body, SLACK_SECTION)
    const thread = section?.match(/https?:\/\/\S+/)?.[0]
    // Un hilo que no nació pidiendo review de ESTE PR (el de su PRD, el de un PR anterior de la
    // task) recibe el primer pedido —el texto completo—, no un re-review.
    const reviewed = thread ? await this.reviewedIn(thread, section ?? '', pr.html_url) : false
    const kind = reviewed ? 're-review' : 'first'
    const message = [
      buildSlackReviewMessage({
        kind,
        reviewers: target.reviewers,
        prUrl: pr.html_url,
        prTitle: pr.title,
        messages: target.messages,
      }),
      warning,
    ]
      .filter(Boolean)
      .join('\n\n')
    const note = warning ? ` (${warning})` : ''
    const posted = await slack.postMessage({
      channel,
      // El mensaje que abre el hilo lleva SIEMPRE el issue y el PR: con ellos una respuesta en el
      // hilo se resuelve a su task sin buscar (`src/intake/slack.ts`), aunque la plantilla no los
      // incluya.
      text: thread
        ? message
        : withThreadRefs(message, `${task.owner}/${task.repo}#${task.number}`, pr.html_url),
      ...(thread ? { threadTs: threadTsOf(thread) } : {}),
    })
    if (thread && reviewed) return `Re-review pedido en el hilo: ${thread}${note}`
    if (thread) {
      await this.notePr(issuePath, section ?? '', pr.html_url)
      return `Review pedido en el hilo: ${thread}${note}`
    }
    return this.saveThread(issuePath, body, posted, note)
  }

  /**
   * El body del issue y a quién y dónde se pide el review. Se lee el issue ANTES de validar el
   * destino: sus asignados deciden a quién se taguea. Sin canal o sin a quién taguear, tira.
   */
  private async destination(task: Task, issuePath: string) {
    const issue = await this.options.github.requestJson<{
      body?: string | null
      assignees?: Array<{ login: string }> | null
    }>(issuePath)
    const { members, unmapped } = mapAssigneesToSlack(
      (issue.assignees ?? []).map((assignee) => assignee.login),
      this.options.users,
    )
    const target = resolveSlackReviewTarget(
      this.options.repo(task.owner, task.repo),
      this.options.project,
      members,
    )
    const blocked = slackReviewBlockedReason(target)
    if (blocked || !target.channel) {
      const reason = blocked ?? 'Falta el canal de Slack'
      throw new Error(
        unmapped.length > 0
          ? `${reason}. Los asignados del issue (${unmapped.join(', ')}) no tienen usuario de Slack: agregalos en runner.yaml → slack.users`
          : reason,
      )
    }
    return { body: issue.body ?? '', target, channel: target.channel }
  }

  /** Anota el PR en el bloque `## Slack`: el próximo pedido de este PR ya es un re-review. Sin la
   *  anotación, ese pedido vuelve a salir como primero: ruido, no un error. */
  private async notePr(issuePath: string, section: string, prUrl: string): Promise<void> {
    const { github } = this.options
    try {
      const fresh = await github.requestJson<{ body?: string | null }>(issuePath)
      const current = readSection(fresh.body ?? '', SLACK_SECTION) ?? section
      await github.requestJson(issuePath, {
        method: 'PATCH',
        body: JSON.stringify({
          body: writeSection(fresh.body ?? '', SLACK_SECTION, `${current.trim()}\nPR: ${prUrl}`),
        }),
      })
    } catch {
      // best-effort
    }
  }

  /** Guarda el link del hilo recién abierto en el bloque `## Slack`. El pedido ya salió: un fallo
   *  acá no lo deshace, sólo hace que el próximo abra otro hilo. */
  private async saveThread(
    issuePath: string,
    body: string,
    posted: { channel: string; ts: string },
    note: string,
  ): Promise<string> {
    const { github, slack } = this.options
    try {
      const link = await slack.permalink(posted.channel, posted.ts)
      await github.requestJson(issuePath, {
        method: 'PATCH',
        body: JSON.stringify({ body: writeSection(body, SLACK_SECTION, `## Slack\n\n${link}`) }),
      })
      return `Review pedido en Slack: ${link}${note}`
    } catch (error) {
      return `Review pedido en Slack, pero no se pudo guardar el link del hilo en el issue (${(error as Error).message}): el próximo pedido va a abrir un hilo nuevo.`
    }
  }

  /**
   * Si el hilo ya pidió review de este PR: el PR está anotado en el bloque (`PR: <url>`) o en el
   * mensaje que abrió el hilo (un hilo que nació en el pedido de review siempre lo trae,
   * `withThreadRefs`). Si la raíz no se puede leer, se asume que sí: es lo que hacía antes.
   */
  private async reviewedIn(thread: string, section: string, prUrl: string): Promise<boolean> {
    if (section.includes(prUrl)) return true
    try {
      const { channel } = parseSlackPermalink(thread)
      const [root] = await this.options.slack.replies({ channel, ts: threadTsOf(thread) }, 1)
      return root === undefined || (root.text ?? '').includes(prUrl)
    } catch {
      return true
    }
  }

  /** El PR del evento, o el abierto desde la branch de la task. */
  private async pullRequest(task: Task): Promise<PullRequest> {
    const { github } = this.options
    const base = `/repos/${task.owner}/${task.repo}/pulls`
    if (task.prNumber) return github.requestJson<PullRequest>(`${base}/${task.prNumber}`)
    if (!task.branch) throw new Error('La task no tiene PR ni branch de la que buscarlo')
    const head = encodeURIComponent(`${task.owner}:${task.branch}`)
    const [open] = await github.requestJson<PullRequest[]>(`${base}?state=open&head=${head}`)
    if (!open) throw new Error(`La task no tiene un PR abierto (branch ${task.branch})`)
    return open
  }

  /** Falla si el CI corre (`CiRunningError`), terminó en rojo o quedó cancelado (salvo
   *  `allowFailed`): el mismo criterio que `rollupCi` (`task.ci`), rojo > pendiente > cancelado.
   *  Con `allowFailed` devuelve los checks cancelados: el commit quedó sin verificar y el pedido
   *  lo avisa (`cancelledCiWarning`). */
  private async assertCi(task: Task, pr: PullRequest, allowFailed: boolean): Promise<string[]> {
    const { check_runs: all } = await this.options.github.requestJson<{
      check_runs: Array<{ id: number; name: string; status: string; conclusion: string | null }>
    }>(`/repos/${task.owner}/${task.repo}/commits/${pr.head.sha}/check-runs?per_page=100`)
    // Sólo la última corrida de cada check: un duplicado cancelado y reemplazado no es un rojo.
    const check_runs = latestCheckRuns(all)
    const running = check_runs.filter((run) => run.status !== 'completed')
    if (running.length > 0)
      throw new CiRunningError(
        pr.number,
        running.map((run) => run.name),
      )
    const cancelled = check_runs.filter(isCancelledCheck).map((run) => run.name)
    if (allowFailed) return cancelled
    const red = check_runs.filter(isRedCheck)
    if (red.length > 0) {
      throw new Error(
        `El CI del PR #${pr.number} terminó en rojo (${red.map((run) => run.name).join(', ')}) — pasá allowFailedCi para pedir review igual`,
      )
    }
    if (cancelled.length > 0) {
      throw new Error(
        `El CI del PR #${pr.number} quedó cancelado (${cancelled.join(', ')}) — relanzalo, o pasá allowFailedCi para pedir review igual`,
      )
    }
    return cancelled
  }
}

/** La línea que el pedido suma cuando el CI quedó cancelado: quien revisa es quien lo relanza. */
export function cancelledCiWarning(cancelled: string[]): string | undefined {
  if (cancelled.length === 0) return undefined
  return `⚠️ El CI quedó cancelado (${cancelled.join(', ')}): este commit no está verificado. Relanzalo desde el PR antes de mergear.`
}

/** La línea que el pedido suma cuando el PR tiene commits que el gate no revisó (un push durante
 *  el review): quien revisa sabe que lo nuevo no pasó por el reviewer. */
export function movedHeadWarning(reviewed: string | undefined, head: string): string | undefined {
  if (!reviewed || reviewed === head) return undefined
  return `⚠️ El review automático fue sobre \`${reviewed.slice(0, 7)}\`; el PR ya está en \`${head.slice(0, 7)}\`: lo nuevo no lo revisó.`
}

/** El texto con el issue (`owner/repo#N`) y la URL del PR al final, si la plantilla no los trae. */
export function withThreadRefs(text: string, issueRef: string, prUrl: string): string {
  const missing = [
    text.includes(issueRef) ? undefined : `Issue: ${issueRef}`,
    text.includes(prUrl) ? undefined : prUrl,
  ].filter((line): line is string => line !== undefined)
  return missing.length > 0 ? `${text}\n${missing.join('\n')}` : text
}

/** La task del evento (lo que publica `resolve_task`). */
function taskFrom(ctx: PipelineExecutionContext): Task {
  const payload = ctx.event.payload as {
    owner?: string
    repo?: string
    number?: number
    task?: { branch?: string; pr?: { number?: number } }
    pr?: { number?: number }
  }
  const { owner, repo, number } = payload
  if (!owner || !repo || typeof number !== 'number') {
    throw new Error(
      'el evento no trae la task (owner/repo/number): request_slack_review corre sobre una task',
    )
  }
  const prNumber = payload.task?.pr?.number ?? payload.pr?.number
  return {
    owner,
    repo,
    number,
    ...(payload.task?.branch ? { branch: payload.task.branch } : {}),
    ...(typeof prNumber === 'number' ? { prNumber } : {}),
  }
}
