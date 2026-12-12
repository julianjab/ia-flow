import { render, templateRoot } from '../../template/Template.js'
import { type PipelineExecutionContext, Runnable, type RunnableProps } from '../Runnable.js'

/**
 * Lo que una corrida dejó dicho sobre el evento, para el log de eventos:
 * - `ignored`: una salida decidió no hacer nada («ignorado por <salida>»);
 * - `log`: una entrada visible, con su texto ya resuelto.
 */
export interface StepNote {
  /** `exhausted` no lo deja un paso: lo deja el engine cuando la pipeline agotó su `maxRuns` y
   *  corrió `onExhausted` (ver `dispatchDecisions`). */
  kind: 'ignored' | 'log' | 'exhausted'
  text: string
}

export interface NoteStepProps extends RunnableProps {
  kind: Exclude<StepNote['kind'], 'exhausted'>
  /** `ignored`: la salida que ignora. `log`: el texto; admite `{{...}}`. */
  text: string
}

/**
 * Los pasos `ignore` y `log`: no tocan nada afuera, sólo dejan una nota que el engine pega a la
 * decisión de la pipeline sobre el evento (`DispatchDecision.notes`). Son efectos de una salida
 * (de un agente, o el `onError` de un paso) o un paso más.
 */
export class NoteStep extends Runnable {
  private readonly props: NoteStepProps

  constructor(props: NoteStepProps) {
    super(props)
    this.props = props
  }

  async run(ctx: PipelineExecutionContext): Promise<StepNote> {
    const note: StepNote =
      this.props.kind === 'ignored'
        ? { kind: 'ignored', text: `ignorado por ${this.props.text}` }
        : { kind: 'log', text: String(render(this.props.text, templateRoot(ctx)) ?? '') }
    ctx.note?.(note)
    return note
  }
}
