import { Condition, type ExitRoute, ParallelGroup } from '@ia-flow/agent-engine'
import { createLogger } from '@ia-flow/telemetry'
import { z } from 'zod'
import type { StepBuildContext, StepFactory } from '../StepFactory.js'
import { ConditionRows, RouteToNode, StepNode, WhenTextNode } from '../schema.js'

/** Una o varias salidas de los miembros. */
const Exits = z.union([z.string().min(1), z.array(z.string().min(1)).min(1)])

const GroupRouteNode = z.strictObject({
  to: RouteToNode.optional(),
  /** El reporte de cierre del grupo para este veredicto. */
  report: StepNode.nullable().optional(),
})

/** Una salida del grupo en la forma del core v3: `default` lo que corre si la pipeline no la
 *  reclama en `outcomes` (sin él, termina ahí) y `report` su reporte de cierre. Sin `description`
 *  ni `input`: el veredicto lo saca `until`, no un modelo. */
const GroupExitNode = z.strictObject({
  default: RouteToNode.optional(),
  report: StepNode.nullable().optional(),
})

const log = createLogger('agent-engine.definitions')

const Node = z.strictObject({
  /** Los pasos que corren a la vez: agentes que no pausan. */
  parallel: z.array(StepNode).min(2),
  /** Obligatorio: `steps.<id>`, el span `group <id>` y `routes.<id>` en la pipeline. */
  id: z.string().min(1),
  /** Pasa si TODOS (`all`) o ALGUNO (`any`) de los miembros que corrieron eligió una de esas
   *  salidas. Una lista, porque los vocabularios difieren (`approved` del reviewer, `passed` del
   *  e2e). */
  until: z.union([z.strictObject({ all: Exits }), z.strictObject({ any: Exits })]),
  /** Ids de miembros CONSULTIVOS: corren y reportan, pero no votan ni hacen fallar al grupo. */
  advisory: z.array(z.string().min(1)).optional(),
  /** A dónde lleva cada veredicto (core v3): ver `GroupExitNode`. */
  exits: z
    .strictObject({ passed: GroupExitNode.optional(), failed: GroupExitNode.optional() })
    .optional(),
  /** La forma vieja de `exits` (`to`/`report`): se acepta con un aviso. No con las dos. */
  routes: z
    .strictObject({ passed: GroupRouteNode.optional(), failed: GroupRouteNode.optional() })
    .optional(),
  /** El reporte de cierre del grupo. Default: ninguno — cada miembro ya publica el suyo. */
  report: StepNode.nullable().optional(),
  when: ConditionRows.optional(),
  whenText: WhenTextNode.optional(),
  continueOnError: z.boolean().optional(),
})

const list = (exits: string | string[]) => (Array.isArray(exits) ? exits : [exits])

/**
 * `{ parallel: [{ agent: reviewer }, { agent: e2e-qa, when: [...] }], id: gate, until: { all:
 * [approved, passed] }, exits: { passed: { default: [...] }, failed: { default: [...] } } }`.
 *
 * El `onError` y el `onInterrupt` del grupo son los de la cascada (pipeline > proyecto).
 */
export class ParallelStepFactory implements StepFactory<z.infer<typeof Node>> {
  readonly keyword = 'parallel'
  readonly schema = Node

  create(node: z.infer<typeof Node>, context: StepBuildContext): ParallelGroup {
    const members = node.parallel.map((member, index) =>
      context.step(member, `${context.where}.parallel[${index}]`),
    )
    if (node.exits && node.routes) {
      throw new Error(`${context.where}: exits y routes a la vez — las salidas van en exits`)
    }
    if (node.routes) {
      log.warn(
        `${context.where}: routes está deprecado en el grupo "${node.id}" — las salidas van en exits (passed/failed: default/report)`,
      )
    }
    const route = (name: 'passed' | 'failed'): ExitRoute | undefined => {
      const exit = node.exits?.[name]
      const old = node.routes?.[name]
      const declared = exit ? { to: exit.default, report: exit.report } : old
      if (!declared) return undefined
      const where = exit ? `${context.where}.exits.${name}` : `${context.where}.routes.${name}`
      const to = context.routeTo(declared.to, `${where}.${exit ? 'default' : 'to'}`)
      return {
        ...(to !== undefined ? { to } : {}),
        ...(declared.report === null
          ? { report: null }
          : declared.report !== undefined
            ? { report: context.step(declared.report, `${where}.report`) }
            : {}),
      }
    }
    const passed = route('passed')
    const failed = route('failed')
    return new ParallelGroup({
      id: node.id,
      members,
      until: 'all' in node.until ? { all: list(node.until.all) } : { any: list(node.until.any) },
      ...(node.advisory ? { advisory: node.advisory } : {}),
      routes: { ...(passed ? { passed } : {}), ...(failed ? { failed } : {}) },
      ...(node.report === null
        ? { report: null }
        : node.report !== undefined
          ? { report: context.step(node.report, `${context.where}.report`) }
          : {}),
      when: Condition.fromRows(node.when),
      ...context.whenText(node.whenText),
      ...(node.continueOnError !== undefined ? { continueOnError: node.continueOnError } : {}),
    })
  }
}
