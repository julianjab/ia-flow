import { createLogger } from '@ia-flow/telemetry'
import { EventFilter, type EventFilterProps } from '../../condition/EventFilter.js'
import { type RouteTo, routeTargets } from '../../routing/ExitRoutes.js'
import {
  type PipelineExecutionContext,
  type Resumable,
  Runnable,
  type RunnableProps,
  type StepOutcome,
} from '../Runnable.js'
import { Pause, TIMEOUT_BRANCH } from './Pause.js'

/** Una forma de reanudar: los eventos que la despiertan y qué corre al despertar. */
export interface PauseBranchProps extends EventFilterProps {
  /** Qué corre al reanudar por esta rama (después sigue la pipeline). `END` o nada: sólo sigue. */
  to?: RouteTo
}

export interface PauseActionProps extends RunnableProps {
  /** Obligatorio: el `Checkpoint` guarda la pausa por id, para encontrarla al reanudar. */
  id: string
  /** Las formas de reanudar, por nombre (`green`, `red`, …). Al menos una, o un `timeout`. */
  branches?: Record<string, PauseBranchProps>
  /** Si no llega nada en `afterMs`, reanuda por la rama `timeout` (con su `to`). Sin esto, una
   *  pausa espera hasta que llegue una de sus ramas o la reemplace otra corrida de la task. */
  timeout?: { afterMs: number; to?: RouteTo }
  /**
   * El sondeo: un paso que mira el mundo (el CI del PR) y devuelve el nombre de la rama por la
   * que seguir —un string, o un objeto con `branch`— o nada si todavía no hay que seguir. Corre
   * al armar la pausa, así lo que ya pasó no espera un evento que no va a llegar, y otra vez cada
   * vez que la despierta un evento de sus ramas: ahí los `on` de las ramas son "mirar de nuevo",
   * y la rama la decide el sondeo, no el evento. Al vencer sondea una última vez antes de seguir
   * por `timeout`. Si tira, se loguea y la pausa sigue esperando.
   */
  check?: Runnable
}

/** Lo que deja en `steps.<pausa>` una pausa con sondeo que decidió su rama. */
export interface CheckedBranch {
  branch: string
  /** Lo que devolvió el sondeo (ej. el sha que miró). */
  check: unknown
}

/** Lo que una pausa con sondeo guarda para re-pausarse con el mismo vencimiento. */
interface CheckedState {
  expiresAt?: number
}

/**
 * Un paso que pausa la ejecución hasta que llegue un evento: el engine corta la pipeline acá,
 * libera el lugar de la task y, cuando llega un evento que pasa una de sus ramas, sigue desde acá
 * corriendo el `to` de esa rama. Va como destino de una salida (ej. después de abrir el PR,
 * esperar el CI) o en `do[]`. Sólo corre dentro de una ejecución (`EngineOptions.executions`).
 *
 * Con `check` no espera a ciegas: al reanudarse se corre a sí misma (`resumesItself`), sondea y
 * sigue por la rama que diga el sondeo, o vuelve a pausar con el mismo vencimiento.
 */
export class PauseAction extends Runnable implements Resumable {
  readonly log = createLogger('agent-engine.pipeline')
  declare readonly id: string
  private readonly branches: Array<{ name: string; filter: EventFilter; to?: RouteTo }>
  readonly timeout?: { afterMs: number; to?: RouteTo }
  readonly check?: Runnable

  constructor(props: PauseActionProps) {
    super(props)
    this.branches = Object.entries(props.branches ?? {}).map(([name, branch]) => ({
      name,
      filter: new EventFilter(branch),
      ...(branch.to !== undefined ? { to: branch.to } : {}),
    }))
    this.timeout = props.timeout
    if (props.check) this.check = props.check
    if (this.branches.some((branch) => branch.name === TIMEOUT_BRANCH)) {
      throw new Error(`PauseAction(${props.id}): "${TIMEOUT_BRANCH}" es la rama de \`timeout\``)
    }
    if (this.branches.length === 0 && !this.timeout) {
      throw new Error(`PauseAction(${props.id}): sin ramas ni timeout nunca se reanudaría`)
    }
  }

  /** Con sondeo, al reanudarse corre ella misma (sondea y decide la rama), no el `to` de la rama
   *  que la despertó. */
  get resumesItself(): boolean {
    return this.check !== undefined
  }

  /** Lo que corre al reanudar por `branch`. */
  targetsOf(branch: string): Runnable[] {
    if (branch === TIMEOUT_BRANCH) return routeTargets(this.timeout?.to)
    return routeTargets(this.branches.find((b) => b.name === branch)?.to)
  }

  /** Las ramas por las que se puede reanudar, `timeout` incluida si la tiene. */
  get branchNames(): string[] {
    return [...this.branches.map((b) => b.name), ...(this.timeout ? [TIMEOUT_BRANCH] : [])]
  }

  /** Todo lo que puede correr al reanudar, por cualquier rama. */
  get allTargets(): Runnable[] {
    return [
      ...this.branches.flatMap((branch) => routeTargets(branch.to)),
      ...routeTargets(this.timeout?.to),
    ]
  }

  override asResumable(): Resumable {
    return this
  }

  /** Al reanudarse por sí misma, su `when` ya pasó cuando se armó: no se vuelve a evaluar contra
   *  el evento que la despertó. */
  override shouldRun(ctx: PipelineExecutionContext): boolean {
    return this.resuming(ctx) || super.shouldRun(ctx)
  }

  override outcome(output: unknown): StepOutcome {
    if (output instanceof Pause) return { kind: 'pause', pause: output }
    const { branch } = output as CheckedBranch
    return { kind: 'branch', output, branch }
  }

  /** Devuelve la `Pause`: la `Pipeline` la ve, corta y le pide a la ejecución que se pause. Con
   *  sondeo, si ya hay rama, la rama (`CheckedBranch`): la pipeline sigue por ella sin pausar. */
  async run(ctx: PipelineExecutionContext): Promise<Pause | CheckedBranch> {
    const resuming = this.resuming(ctx)
    const expiresAt = resuming
      ? (ctx.resume?.state as CheckedState | undefined)?.expiresAt
      : this.timeout
        ? Date.now() + this.timeout.afterMs
        : undefined
    if (this.check) {
      const decided = await this.probe(ctx)
      if (decided) return decided
      if (resuming && ctx.resume?.branch === TIMEOUT_BRANCH) {
        return { branch: TIMEOUT_BRANCH, check: undefined }
      }
    }
    return new Pause(
      this.id,
      this.branches.map(({ name, filter }) => ({ name, filter })),
      expiresAt,
      this.check
        ? ({ ...(expiresAt !== undefined ? { expiresAt } : {}) } as CheckedState)
        : undefined,
    )
  }

  /** Si esta corrida retoma esta misma pausa (sólo con sondeo: sin él, corre el `to` de la rama). */
  private resuming(ctx: PipelineExecutionContext): boolean {
    return this.check !== undefined && ctx.resume?.step === this.id
  }

  /** La rama que dice el sondeo, o nada (todavía no, o falló: se sigue esperando). */
  private async probe(ctx: PipelineExecutionContext): Promise<CheckedBranch | undefined> {
    let output: unknown
    try {
      output = await (this.check as Runnable).run(ctx)
    } catch (error) {
      this.log.warn(`${this.id}: el sondeo falló, sigo esperando — ${(error as Error).message}`)
      return undefined
    }
    const branch =
      typeof output === 'string'
        ? output
        : ((output as { branch?: unknown } | null | undefined)?.branch as string | undefined)
    if (!branch) return undefined
    if (!this.branchNames.includes(branch) || branch === TIMEOUT_BRANCH) {
      throw new Error(
        `PauseAction(${this.id}): el sondeo eligió "${branch}", que no es una de sus ramas (${this.branches.map((b) => b.name).join(', ')})`,
      )
    }
    return { branch, check: output }
  }
}
