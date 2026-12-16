import { type Agent, Condition } from '@ia-flow/agent-engine'
import { z } from 'zod'
import type { StepBuildContext, StepFactory } from '../StepFactory.js'
import { ConditionRows, StepExitNode, WhenTextNode } from '../schema.js'

const Node = z.strictObject({
  agent: z.string().min(1),
  /** Se antepone a su prompt en ESTE paso: por qué corre acá. */
  brief: z.string().optional(),
  /** Un brief por valor de `briefKey` (ej. `reason`), elegido al correr; `default` si no hay. */
  briefs: z.record(z.string().min(1), z.string()).optional(),
  /** La ruta del payload que elige el brief de `briefs`. */
  briefKey: z.string().min(1).optional(),
  /** El `when` de este paso. */
  when: ConditionRows.optional(),
  /** El gate semántico de este paso; gana sobre el del agente. */
  whenText: WhenTextNode.optional(),
  /** `null`: en este paso el engine no publica su reporte (un gate que sólo vota). */
  report: z.null().optional(),
  /** Ids de sus actions que en este paso no recibe (ej. `review_pull_request` de un gate mudo). */
  withoutActions: z.array(z.string().min(1)).min(1).optional(),
  /** Las salidas que ofrece en este paso, y sólo ésas (más `failed` e `interrupted`): cada una
   *  `{}` o con su `description`/`report` propios. */
  exits: z.record(z.string(), StepExitNode).optional(),
})

/**
 * `{ agent: implementer }`: el agente de la fuente (`agents/*.yaml`) con ese id. Con `brief`,
 * `briefs` + `briefKey` (el brief según un campo del evento, ej. la razón con que lo pidieron),
 * `when`, `whenText`, `report: null`, `withoutActions` o `exits`, una instancia propia de este paso
 * (el mismo agente, con eso ajustado); sin ellos, la compartida por toda la fuente.
 */
export class AgentStepFactory implements StepFactory<z.infer<typeof Node>> {
  readonly keyword = 'agent'
  readonly schema = Node

  create(node: z.infer<typeof Node>, context: StepBuildContext): Agent {
    if ((node.briefs === undefined) !== (node.briefKey === undefined)) {
      throw new Error(`${context.where}: briefs y briefKey van juntos`)
    }
    if (node.briefs && node.brief !== undefined) {
      throw new Error(`${context.where}: brief o briefs, no los dos`)
    }
    const own =
      node.brief !== undefined ||
      node.briefs !== undefined ||
      node.when !== undefined ||
      node.whenText !== undefined ||
      node.report !== undefined ||
      node.withoutActions !== undefined ||
      node.exits !== undefined
    if (!own) return context.agent(node.agent)
    return context.agent(node.agent, {
      ...(node.brief !== undefined ? { brief: node.brief } : {}),
      ...(node.briefs && node.briefKey
        ? { briefs: { key: node.briefKey, texts: node.briefs } }
        : {}),
      ...(node.when ? { when: Condition.fromRows(node.when) } : {}),
      ...context.whenText(node.whenText),
      ...(node.report === null ? { withoutReport: true } : {}),
      ...(node.withoutActions ? { withoutActions: node.withoutActions } : {}),
      ...(node.exits ? { exits: node.exits } : {}),
    })
  }
}
