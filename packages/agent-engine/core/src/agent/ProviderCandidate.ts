import { Conditional, type ConditionalProps } from '../condition/Conditional.js'
import type { PipelineExecutionContext } from '../pipeline/Runnable.js'

/**
 * Un provider candidato de un agente (`AgentDefinitionProps.providers`): con qué config corre en
 * él y cuándo es elegible — un `when`/`whenText` contra el evento, como el de un paso. El agente
 * usa el primero elegible que tenga lugar (ver `Agent`).
 */
export interface ProviderChoice extends ConditionalProps {
  /** Un provider registrado en el `ProviderRegistry` — o un prefijo con `*` al final
   *  (`remote:*`): todos los registrados en ese momento que empiecen así, en el orden en que se
   *  registraron, cada uno con esta misma config y este `when`. */
  id: string
  /** Su `providerConfig` en este agente: cada provider tiene la suya. */
  config?: Record<string, unknown>
  /** Sólo providers de este tipo (`Provider.kind`): un `remote:*` con `type: anthropic-api` cubre
   *  sólo los hosts que corren la Messages API, y su `config` es la de ese tipo. Sin esto,
   *  cualquiera. */
  type?: string
}

export class ProviderCandidate extends Conditional {
  readonly id: string
  readonly config: Record<string, unknown>
  readonly type: string | undefined

  constructor(private readonly choice: ProviderChoice) {
    super(choice)
    this.id = choice.id
    this.config = choice.config ?? {}
    this.type = choice.type
  }

  /** Por qué `provider` no es del tipo que pide, o `undefined` si lo es (o no pide ninguno). */
  wrongKind(provider: { kind?: string } | undefined): string | undefined {
    if (!this.type || provider?.kind === this.type) return undefined
    return `pide un provider ${this.type} y éste es ${provider?.kind ?? 'de tipo desconocido'}`
  }

  /** Un comodín (`remote:*`): se resuelve contra lo registrado al elegir. */
  get wildcard(): boolean {
    return this.id.endsWith('*')
  }

  /** Los ids registrados que cubre (el suyo, o los que empiezan con su prefijo). */
  covers(id: string): boolean {
    return this.wildcard ? id.startsWith(this.id.slice(0, -1)) : id === this.id
  }

  /** El mismo candidato para un provider concreto que cubre su comodín. */
  withId(id: string): ProviderCandidate {
    return new ProviderCandidate({ ...this.choice, id })
  }

  /** Por qué no es elegible para esta corrida, o `undefined` si lo es. Evalúa contra lo mismo que
   *  el `when` de un paso: el payload del evento y `steps`. */
  async ineligible(ctx: PipelineExecutionContext): Promise<string | undefined> {
    const payload = ctx.event.payload
    const base = typeof payload === 'object' && payload !== null ? payload : {}
    const subject = { ...base, steps: ctx.steps }
    return (
      this.explainConditions(subject) ??
      (await this.explainText(subject, ctx.classifier, ctx.event))
    )
  }
}
