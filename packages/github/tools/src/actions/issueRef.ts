import type { PipelineExecutionContext } from '@ia-flow/agent-engine'

export interface IssueRef {
  owner: string
  repo: string
  number: number
}

/** De dónde sale el issue sobre el que actúa una acción. Nunca del modelo: una acción de pipeline
 *  actúa sobre el issue del evento, y el modelo no puede redirigirla a otro. */
export type IssueRefResolver = (ctx: PipelineExecutionContext) => IssueRef

/** De dónde sale la rama de la task. Nunca del modelo: una acción de pipeline actúa sobre la
 *  rama que el engine le asignó a la task, no sobre una que el modelo elija. */
export type BranchResolver = (ctx: PipelineExecutionContext) => string

/** De dónde sale el número de PR de la corrida, si hay uno. */
export type PrNumberResolver = (ctx: PipelineExecutionContext) => number | undefined

function payloadOf(ctx: PipelineExecutionContext): Record<string, unknown> {
  const payload = ctx.event.payload
  return typeof payload === 'object' && payload !== null ? (payload as Record<string, unknown>) : {}
}

/** El issue o PR de un webhook crudo de GitHub (`issue_comment`, `issues`, `pull_request`…):
 *  `repository.full_name` y el número del issue o del PR. */
function rawIssueRef(payload: Record<string, unknown>): IssueRef | undefined {
  const repository = payload.repository as { full_name?: unknown } | undefined
  const issue = payload.issue as { number?: unknown } | undefined
  const pr = payload.pull_request as { number?: unknown } | undefined
  const number = issue?.number ?? pr?.number
  const fullName = repository?.full_name
  if (typeof fullName !== 'string' || typeof number !== 'number') return undefined
  const [owner, repo] = fullName.split('/')
  return owner && repo ? { owner, repo, number } : undefined
}

/** El `issue` del scope (`owner/repo#n`): lo pone el runner desde el delivery y lo hereda todo
 *  evento derivado (un `emit` del lienzo), aunque su payload no traiga el issue. */
function scopeIssueRef(scope: Record<string, unknown> | undefined): IssueRef | undefined {
  const issue = scope?.issue
  if (typeof issue !== 'string') return undefined
  const match = /^([^/\s#]+)\/([^/\s#]+)#(\d+)$/.exec(issue)
  return match
    ? { owner: match[1] as string, repo: match[2] as string, number: Number(match[3]) }
    : undefined
}

/** Default: los campos de `GithubIssuePayload` (`@ia-flow/github-webhook`) — `owner`, `repo`,
 *  `number` en el payload del evento —; si no están, el issue o PR de un webhook crudo de GitHub
 *  (una pipeline sobre `github.*` sin `resolve_task`); y si tampoco, el `issue` del scope (un
 *  evento derivado con su propio payload). */
export const issueFromPayload: IssueRefResolver = (ctx) => {
  const payload = payloadOf(ctx)
  const { owner, repo, number } = payload
  if (typeof owner === 'string' && typeof repo === 'string' && typeof number === 'number') {
    return { owner, repo, number }
  }
  const raw = rawIssueRef(payload) ?? scopeIssueRef(ctx.event.scope)
  if (raw) return raw
  throw new Error(
    'GithubAction: el evento no trae owner/repo/number, un issue o PR crudo ni un issue en su scope — pasá un `issue` resolver propio',
  )
}

/** Default: `pr.number` o `prNumber` en el payload del evento. */
export const prFromPayload: PrNumberResolver = (ctx) => {
  const payload = payloadOf(ctx)
  const pr = payload.pr as { number?: unknown } | undefined
  const candidate = pr?.number ?? payload.prNumber
  return typeof candidate === 'number' ? candidate : undefined
}

/** Un nombre de rama que se puede mandar a la API sin sorpresas: segmentos `[A-Za-z0-9._-]`
 *  separados por `/`, sin `..`, sin empezar/terminar en `/` ni `.lock`. Más estricto que las
 *  reglas de git a propósito. */
const SAFE_BRANCH = /^(?!.*\.\.)(?!.*\.lock$)[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)*$/

export function assertSafeBranch(branch: string): string {
  if (!SAFE_BRANCH.test(branch) || branch.length > 200) {
    throw new Error(`GithubAction: nombre de rama inválido: "${branch}"`)
  }
  return branch
}

/** Default: `task.branch` en el payload del evento — la rama que el engine le asigna a la task. */
export const branchFromPayload: BranchResolver = (ctx) => {
  const task = payloadOf(ctx).task as { branch?: unknown } | undefined
  if (typeof task?.branch !== 'string' || task.branch.length === 0) {
    throw new Error(
      'GithubAction: el evento no trae task.branch — pasá un `branch` resolver propio',
    )
  }
  return assertSafeBranch(task.branch)
}

/** De dónde sale la rama de un prerrequisito sobre la que se apila la de la task, si hay una. */
export type StackBaseResolver = (ctx: PipelineExecutionContext) => string | undefined

/** Default: `task.stack.branch` en el payload del evento — la rama del prerrequisito del mismo repo
 *  con PR abierto sobre la que se construye la task (`stackOf`). Sin apilar, `undefined`. */
export const stackBaseFromPayload: StackBaseResolver = (ctx) => {
  const task = payloadOf(ctx).task as { stack?: { branch?: unknown } } | undefined
  const branch = task?.stack?.branch
  return typeof branch === 'string' && branch.length > 0 ? assertSafeBranch(branch) : undefined
}
