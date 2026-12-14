import {
  type PipelineExecutionContext,
  Runnable,
  type RunnableProps,
  type StepKind,
} from './Runnable.js'

export interface ChooseStepProps extends RunnableProps {
  /** Las alternativas, en orden: corre sólo la primera cuyo `when`/`whenText` pasa. */
  alternatives: Runnable[]
}

/** Lo que deja un `choose` en `ctx.steps[<id>]`: qué alternativa corrió (`null`: ninguna pasó). */
export interface ChoiceResult {
  chose: string | null
}

/**
 * Alternativas de las que corre UNA: la primera cuyo `when`/`whenText` pasa — un agente por
 * columna, tipo o repo, sin que dos corran para el mismo evento. Es lo que `firstMatch: true`
 * hace con toda la lista de una pipeline, como un paso más: lo que viene después en `do[]` sí
 * corre, también al reanudar una pausa de la alternativa elegida.
 *
 * Lo corre `StepRunner` (`alternatives` es su señal): la alternativa corre como cualquier paso —
 * su `when`, su span, sus salidas y destinos, su `onError`, su pausa—; `run` acá no se llama.
 */
export class ChooseStep extends Runnable {
  private readonly options: Runnable[]

  constructor(props: ChooseStepProps) {
    super(props)
    if (props.alternatives.length < 2) {
      throw new Error(`ChooseStep(${props.id ?? 'choose'}): necesita al menos dos alternativas`)
    }
    this.options = props.alternatives
  }

  override get kind(): StepKind {
    return 'choice'
  }

  override get alternatives(): Runnable[] {
    return this.options
  }

  async run(_ctx: PipelineExecutionContext): Promise<unknown> {
    throw new Error(`ChooseStep(${this.id ?? 'choose'}): lo corre la pipeline, no se llama directo`)
  }
}
