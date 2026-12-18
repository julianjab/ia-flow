import {
  Action,
  INTERRUPTION_STEP,
  type InterruptionReport,
  type PipelineExecutionContext,
} from '@ia-flow/agent-engine'
import { z } from 'zod'
import { describePublish, type PublishResult } from '../publish.js'
import type { WorkspaceSession } from './WorkspaceSession.js'

const Input = z.strictObject({
  required: z
    .boolean()
    .optional()
    .describe(
      'Si no publica lo que el agente commiteó (un commit WIP del autosalvage en el rango, un remoto que avanzó, un push que falló), tira en vez de seguir: lo que viene después (abrir el PR, esperar su CI) supone que se publicó. Default: no — en un `onError` nunca tiene que tirar.',
    ),
  wip: z
    .boolean()
    .optional()
    .describe(
      'Antes de publicar, commitea lo que quedó sin commitear como trabajo a medias ("wip: interrumpido por <motivo>" en un `onInterrupt`). Nunca tira: lo que no pudo, lo dice. Para el `onInterrupt` de un agente con worktree.',
    ),
})

/** Lo que `publish_branch` no publicó y deja la rama del PR sin los commits de la corrida. */
const UNPUBLISHED = new Set<PublishResult['status']>(['skipped', 'diverged', 'failed'])

/** La interrupción que atiende este paso, si corre en un `onInterrupt`. */
const interruptionOf = (ctx: PipelineExecutionContext) =>
  ctx.steps?.[INTERRUPTION_STEP] as InterruptionReport | undefined

/** El mensaje del commit del trabajo a medias: el motivo de la interrupción, si la hubo. */
function wipMessage(ctx: PipelineExecutionContext): string {
  const reason = interruptionOf(ctx)?.reason.split('\n')[0]?.trim()
  return reason ? `wip: interrumpido por ${reason}` : 'wip: trabajo a medias'
}

/**
 * Paso de pipeline que publica en `origin/<branch>` los commits que el agente dejó en el worktree
 * de la corrida y no pudo pushear (el MCP de GitHub sin auth, el shell sin credenciales): con la
 * credencial del runner, sin force y nunca a una branch protegida. Va antes de
 * `ensure_pull_request`, para que el PR se abra con el código, y en las salidas de error, para que
 * el trabajo no quede sólo en disco.
 *
 * Si la corrida fue en un host remoto, el worktree no está acá: el host ya publicó al cerrar la
 * corrida. Sin workspace, no hace nada. Por default nunca falla la ruta: lo que no pudo, lo dice.
 * Con `required: true` (la salida `done` de un implementer) tira si no publicó: sin eso la ruta
 * seguía como si el PR tuviera el código —la espera del CI despertaba con el CI del head viejo y
 * movía la card— y el error lleva el motivo al `onError` (bloquear la task para que alguien mire).
 *
 * Con `wip: true` (el `onInterrupt` de un implementer) commitea antes lo que el agente dejó sin
 * commitear, para que lo que llevaba no se pierda aunque haya cedido sin publicarlo. Nunca tira:
 * un `onInterrupt` que falla haría fallar la corrida, y la interrupción tiene que cerrar igual.
 */
export class PublishBranchAction extends Action<typeof Input, string> {
  readonly description = 'Publica los commits locales del worktree de la corrida en su branch.'
  readonly input = Input

  constructor(private readonly session: WorkspaceSession) {
    super({ id: 'publish_branch' })
  }

  async execute(input: z.infer<typeof Input>, ctx: PipelineExecutionContext): Promise<string> {
    const pending = this.session.prepared(ctx)
    if (!pending) {
      return 'Sin worktree de esta corrida en el runner (no tocó disco, o corrió en un host, que publica al cerrar).'
    }
    // Si un subagente escribió en este worktree, lo protegido se vuelve a verificar antes de publicar.
    await this.session.verify((await pending).path)
    if (input.wip) return this.publishWip(pending, ctx)
    const { path, branch } = await pending
    const result = await this.session.manager.publishBranch(path, branch)
    const described = describePublish(branch, result)
    if (input.required && UNPUBLISHED.has(result.status)) {
      throw new Error(`publish_branch: ${described} — la rama del PR no tiene lo que se commiteó`)
    }
    return described
  }

  /** Commitea y publica lo que quedó; lo que hizo (o por qué no pudo) queda también en
   *  `steps.interruption.progress`, que es lo que lee el reporte de la interrupción. */
  private async publishWip(
    pending: NonNullable<ReturnType<WorkspaceSession['prepared']>>,
    ctx: PipelineExecutionContext,
  ): Promise<string> {
    let outcome: string
    try {
      const { path, branch } = await pending
      const message = wipMessage(ctx)
      const committed = await this.session.manager.commitWip(path, branch, message)
      const described = describePublish(
        branch,
        await this.session.manager.publishBranch(path, branch),
      )
      outcome = committed
        ? `commiteé lo que quedó sin commitear ("${message}"); ${described}`
        : described
    } catch (err) {
      outcome = `no pude publicar lo que quedó: ${err instanceof Error ? err.message : String(err)}`
    }
    const interruption = interruptionOf(ctx)
    if (interruption) interruption.progress = `${interruption.progress}\n\nPublicación: ${outcome}`
    return outcome
  }
}
