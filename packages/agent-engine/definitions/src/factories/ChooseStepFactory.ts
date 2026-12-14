import { ChooseStep, Condition } from '@ia-flow/agent-engine'
import { z } from 'zod'
import type { StepBuildContext, StepFactory } from '../StepFactory.js'
import { CommonStepShape, StepNode } from '../schema.js'

const Node = z.strictObject({
  /** Las alternativas, en orden: corre sólo la primera cuyo `when`/`whenText` pasa. */
  choose: z.array(StepNode).min(2),
  ...CommonStepShape,
})

/**
 * `{ choose: [{ agent: frontend-refiner, when: [...] }, { agent: refiner }], id: pick }`: de las
 * alternativas corre UNA, la primera que pasa — lo que `firstMatch: true` hace con toda la lista,
 * como un paso más (lo que sigue en `do` corre igual). En `steps.<id>.chose` queda cuál corrió.
 */
export class ChooseStepFactory implements StepFactory<z.infer<typeof Node>> {
  readonly keyword = 'choose'
  readonly schema = Node

  create(node: z.infer<typeof Node>, context: StepBuildContext): ChooseStep {
    const alternatives = node.choose.map((alternative, index) =>
      context.step(alternative, `${context.where}.choose[${index}]`),
    )
    return new ChooseStep({
      alternatives,
      ...(node.id !== undefined ? { id: node.id } : {}),
      when: Condition.fromRows(node.when),
      ...context.whenText(node.whenText),
      ...(node.continueOnError !== undefined ? { continueOnError: node.continueOnError } : {}),
    })
  }
}
