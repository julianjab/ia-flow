import { Action, type PipelineExecutionContext } from '@ia-flow/agent-engine'
import type { GithubClient } from '@ia-flow/github-api'
import { z } from 'zod'
import { type CiVerdict, ciVerdict } from '../task/timeline.js'
import { branchFromPayload, issueFromPayload, prFromPayload } from './issueRef.js'

const Input = z.strictObject({
  noCi: z
    .enum(['wait', 'green'])
    .optional()
    .describe(
      'Qué hacer si el head todavía no tiene CI: esperar (default; un push recién hecho) o tomarlo como verde (un repo sin CI).',
    ),
})

/** Lo que devuelve `pr_ci`: la rama por la que sigue una pausa con sondeo (`green`/`red`; sin
 *  `branch`, todavía no) y lo que miró. */
export interface PrCiResult extends CiVerdict {
  branch?: 'green' | 'red'
  pr: number
  /** El head del PR que miró: el de AHORA, no el del evento. */
  sha: string
}

/**
 * `pr_ci`: el CI del head ACTUAL del PR de la task. Es el sondeo de una pausa (`check` de
 * `pause`): `green`, `red`, o nada si todavía corre. Lee el PR por número —del evento, o el abierto
 * desde la rama de la task— y su `head.sha` en ese momento: el `task.pr.headSha` del evento puede
 * ser viejo (un evento encolado, un push en el medio). Criterio de `ciVerdict`: la última corrida
 * de cada check, un cancelado no frena, un workflow run en cola o un status pendiente sí.
 * Cuesta 4 GETs (el PR, sus check-runs, sus statuses, sus workflow runs).
 */
export class PrCiAction extends Action<typeof Input, PrCiResult> {
  readonly description =
    'El CI del head actual del PR de la task: green, red, o pendiente (sin branch). Para el `check` de una pausa.'
  readonly input = Input
  override readonly sideEffects = 'none' as const

  constructor(private readonly client: GithubClient) {
    super({ id: 'pr_ci' })
  }

  async execute(input: z.infer<typeof Input>, ctx: PipelineExecutionContext): Promise<PrCiResult> {
    const { owner, repo } = issueFromPayload(ctx)
    const base = `/repos/${owner}/${repo}`
    const pr = await this.pullRequest(base, ctx)
    const sha = pr.head.sha
    const [checks, status, runs] = await Promise.all([
      this.client.requestJson<{ check_runs: Parameters<typeof ciVerdict>[0] }>(
        `${base}/commits/${sha}/check-runs?per_page=100`,
      ),
      this.client.requestJson<{ statuses: Parameters<typeof ciVerdict>[1] }>(
        `${base}/commits/${sha}/status`,
      ),
      // Best-effort, como en el intake: sin permiso de `actions` quedan los checks y statuses.
      this.client
        .requestJson<{ workflow_runs: Parameters<typeof ciVerdict>[2] }>(
          `${base}/actions/runs?head_sha=${sha}&per_page=100`,
        )
        .catch(() => ({ workflow_runs: [] })),
    ])
    const verdict = ciVerdict(checks.check_runs, status.statuses, runs.workflow_runs)
    const branch =
      verdict.state === 'success' || (verdict.state === 'none' && input.noCi === 'green')
        ? 'green'
        : verdict.state === 'failure'
          ? 'red'
          : undefined
    return { ...verdict, ...(branch ? { branch } : {}), pr: pr.number, sha }
  }

  /** El PR del evento (`task.pr`, `pr`, `prNumber`), o el abierto desde la rama de la task: el
   *  que abrió `ensure_pull_request` en esta misma corrida no está en el evento que la arrancó. */
  private async pullRequest(
    base: string,
    ctx: PipelineExecutionContext,
  ): Promise<{ number: number; head: { sha: string } }> {
    const task = (ctx.event.payload as { task?: { pr?: { number?: unknown } } }).task
    const number = typeof task?.pr?.number === 'number' ? task.pr.number : prFromPayload(ctx)
    if (number !== undefined) return this.client.requestJson(`${base}/pulls/${number}`)
    const branch = branchFromPayload(ctx)
    const [owner] = base.split('/').slice(2)
    const head = encodeURIComponent(`${owner}:${branch}`)
    const [open] = await this.client.requestJson<Array<{ number: number; head: { sha: string } }>>(
      `${base}/pulls?state=open&head=${head}`,
    )
    if (!open) throw new Error(`La task no tiene un PR abierto (branch ${branch})`)
    return open
  }
}
