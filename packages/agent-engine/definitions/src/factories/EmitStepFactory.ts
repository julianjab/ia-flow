import { Condition, EmitStep } from '@ia-flow/agent-engine'
import { z } from 'zod'
import type { StepBuildContext, StepFactory } from '../StepFactory.js'
import { CommonStepShape, ConditionRows } from '../schema.js'

const Node = z.strictObject({
  emit: z.string().min(1),
  /** Un objeto, o una plantilla entera (`'{{steps.task.payload}}'`). */
  payload: z.unknown().optional(),
  scope: z.unknown().optional(),
  /** Un evento por elemento de esta lista; las plantillas lo ven como `item`. */
  forEach: z.string().min(1).optional(),
  /** El payload del evento de la corrida, con `payload` encima (`{ ...padre, ...payload }`). */
  inherit: z.boolean().optional(),
  /** Publica y sigue: sin esperar lo que dispara y sin la ejecución de la corrida. */
  detach: z.boolean().optional(),
  /** Lo que el evento tiene que seguir cumpliendo cuando su consumidor tome turno: `true` es el
   *  `when` de este paso; o filas propias. */
  guard: z.union([z.literal(true), ConditionRows]).optional(),
  ...CommonStepShape,
})

const readsSteps = (field: string | undefined) => field === 'steps' || field?.startsWith('steps.')

/**
 * `{ emit: issue.ready, payload: {...} }`: publica un evento derivado (`EmitStep`). Tipo, payload
 * y scope admiten `{{...}}`, resueltos al correr contra el payload y los `steps`. `inherit`,
 * `detach` y `guard` hacen de un `emit` el pedido de trabajo de un intérprete: el consumidor recibe
 * la task entera, espera su turno como un evento de afuera y revalida la decisión del intérprete.
 */
export class EmitStepFactory implements StepFactory<z.infer<typeof Node>> {
  readonly keyword = 'emit'
  readonly schema = Node

  create(node: z.infer<typeof Node>, context: StepBuildContext): EmitStep {
    const guard = node.guard === true ? (node.when ?? []) : node.guard
    if (
      guard &&
      Condition.leafRows(guard).some((row) => readsSteps(row.field) || readsSteps(row.valueFrom))
    ) {
      throw new Error(
        `${context.where}: guard no puede leer steps.*: se revalida contra el evento, sin la corrida que lo emitió`,
      )
    }
    if (node.guard === true && guard?.length === 0) {
      throw new Error(`${context.where}: guard: true sin when — no hay nada que revalidar`)
    }
    return new EmitStep({
      type: node.emit,
      ...(node.payload !== undefined ? { payload: node.payload } : {}),
      ...(node.scope !== undefined ? { scope: node.scope } : {}),
      ...(node.forEach ? { forEach: node.forEach } : {}),
      ...(node.inherit ? { inherit: true } : {}),
      ...(node.detach ? { detach: true } : {}),
      ...(guard && guard.length > 0 ? { guard } : {}),
      id: node.id,
      when: Condition.fromRows(node.when),
      ...context.whenText(node.whenText),
      continueOnError: node.continueOnError,
    })
  }
}
