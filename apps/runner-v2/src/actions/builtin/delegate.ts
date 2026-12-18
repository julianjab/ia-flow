/**
 * `delegate_agent`: un agente delega en otros agentes de la config, sin task. Cada agente de
 * `options.agents` es UNA tool con su nombre (`as`), así el modelo nunca elige a quién: elige qué
 * pedir y sobre qué repo del catálogo. Corre en `DelegateDesk`; ver ahí qué se revisa y con qué
 * límites. No escribe nada (el delegado tampoco): no necesita `allowWrite`.
 */
import { Action, type PipelineExecutionContext } from '@ia-flow/agent-engine'
import { z } from 'zod'
import type { DelegateDesk } from '../../delegate/DelegateDesk.js'
import { type DelegateTarget, parseDelegateOptions } from '../../delegate/DelegateOptions.js'
import type { ActionContext } from '../defineAction.js'
import { defineAction } from '../defineAction.js'

const Input = z.strictObject({
  repo: z.string().min(3).describe('owner/repo de uno de los repos del proyecto (su catálogo).'),
  request: z
    .string()
    .min(10)
    .describe('Qué tiene que hacer, con todo el contexto: el delegado no ve tu conversación.'),
  context: z
    .string()
    .optional()
    .describe('Opcional: más contexto (lo que ya se habló, links, restricciones).'),
})

type Declared = ReturnType<DelegateDesk['declare']>

class DelegateTool extends Action<typeof Input, string> {
  override readonly sideEffects = 'none' as const
  readonly input = Input
  readonly description: string

  constructor(
    private readonly desk: DelegateDesk,
    private readonly declaration: Declared,
    private readonly agentId: string,
    private readonly target: DelegateTarget,
    private readonly repos: () => string[],
  ) {
    super({ id: target.as })
    this.description = `${target.description}. Delega en otro agente que lee una copia de solo lectura del repo y te devuelve el resultado (puede tardar varios minutos). No escribe nada.`
  }

  execute(input: z.infer<typeof Input>, ctx: PipelineExecutionContext): Promise<string> {
    return this.desk.run({
      declaration: this.declaration,
      agentId: this.agentId,
      target: this.target,
      input,
      repos: this.repos(),
      ctx,
    })
  }
}

/** Los repos (`owner/repo`) de la fuente que pide: los de su proyecto o, en la global, todos. */
function reposOf(ctx: ActionContext): () => string[] {
  return () =>
    (ctx.project ? [ctx.project] : ctx.projects()).flatMap((project) =>
      project.repos.flatMap((repo) =>
        repo.githubOwner && repo.githubRepo ? [`${repo.githubOwner}/${repo.githubRepo}`] : [],
      ),
    )
}

export default defineAction({
  id: 'delegate_agent',
  create: (ctx) => {
    const where = `${ctx.sourceId}${ctx.agentId ? ` (${ctx.agentId})` : ''}`
    if (!ctx.agentId) {
      throw new Error(`${where}: delegate_agent es una tool de un agente, no un paso de pipeline`)
    }
    const options = parseDelegateOptions(ctx.options, where)
    const declaration = ctx.services.delegates.declare({
      sourceId: ctx.sourceId,
      caller: ctx.agentId,
      options,
      where,
    })
    return Object.entries(options.agents).map(
      ([agentId, target]) =>
        new DelegateTool(ctx.services.delegates, declaration, agentId, target, reposOf(ctx)),
    )
  },
})
