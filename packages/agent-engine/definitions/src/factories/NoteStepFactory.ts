import { Condition, NoteStep } from '@ia-flow/agent-engine'
import { z } from 'zod'
import type { StepBuildContext, StepFactory } from '../StepFactory.js'
import { CommonStepShape } from '../schema.js'

const IgnoreNode = z.strictObject({
  /** La salida que ignora: queda «ignorado por <salida>» en el log de eventos. */
  ignore: z.string().min(1),
  ...CommonStepShape,
})

const LogNode = z.strictObject({
  /** El texto de la entrada; admite `{{...}}`. */
  log: z.string().min(1),
  ...CommonStepShape,
})

function noteStep(
  kind: 'ignored' | 'log',
  text: string,
  node: z.infer<typeof IgnoreNode> | z.infer<typeof LogNode>,
  context: StepBuildContext,
): NoteStep {
  return new NoteStep({
    kind,
    text,
    id: node.id,
    when: Condition.fromRows(node.when),
    ...context.whenText(node.whenText),
    continueOnError: node.continueOnError,
  })
}

/** `{ ignore: aprobado }`: una salida que no hace nada, pero lo dice en el log de eventos. */
export class IgnoreStepFactory implements StepFactory<z.infer<typeof IgnoreNode>> {
  readonly keyword = 'ignore'
  readonly schema = IgnoreNode

  create(node: z.infer<typeof IgnoreNode>, context: StepBuildContext): NoteStep {
    return noteStep('ignored', node.ignore, node, context)
  }
}

/** `{ log: 'pong para {{actor}}' }`: una entrada visible en el log de eventos. */
export class LogStepFactory implements StepFactory<z.infer<typeof LogNode>> {
  readonly keyword = 'log'
  readonly schema = LogNode

  create(node: z.infer<typeof LogNode>, context: StepBuildContext): NoteStep {
    return noteStep('log', node.log, node, context)
  }
}
