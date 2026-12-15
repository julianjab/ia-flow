import { Action, type PipelineExecutionContext } from '@ia-flow/agent-engine'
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
})

/** Lo que `publish_branch` no publicó y deja la rama del PR sin los commits de la corrida. */
const UNPUBLISHED = new Set<PublishResult['status']>(['skipped', 'diverged', 'failed'])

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
    const { path, branch } = await pending
    const result = await this.session.manager.publishBranch(path, branch)
    const described = describePublish(branch, result)
    if (input.required && UNPUBLISHED.has(result.status)) {
      throw new Error(`publish_branch: ${described} — la rama del PR no tiene lo que se commiteó`)
    }
    return described
  }
}
