/**
 * Lo compilado escrito como estaba en disco donde significa lo mismo: así el export toca sólo lo
 * que se editó. Puro. Un `when` con la misma forma normal vuelve a ser el original (con su `logic:
 * or` y su orden); una conjunción editada conserva el orden de sus filas que ya estaban; los
 * eventos, `firstMatch`, las acciones y los destinos de las salidas, igual.
 */
import { isDeepStrictEqual } from 'node:util'
import type { AgentDoc, PipelineDoc } from '@ia-flow/agent-engine-definitions'
import type { ConditionRow } from './card.js'
import { normalForm } from './conditions.js'
import { routeSteps } from './effects.js'
import { effectiveWhen } from './equivalent.js'

type Rows = ConditionRow[] | undefined
type Step = PipelineDoc['do'][number]

const sameWhen = (before: Rows, after: Rows) =>
  isDeepStrictEqual(normalForm(before), normalForm(after))

/** Sin `logic: or`, las filas son una conjunción: su orden no cambia lo que significan. */
const conjunction = (rows: Rows) =>
  (rows ?? []).every((row) => !('logic' in row) || row.logic !== 'or')

/** `after` como `before` si significan lo mismo; si no, una conjunción con las filas que ya
 *  estaban en su orden y las nuevas al final. */
function alignedWhen(before: Rows, after: Rows): Rows {
  if (sameWhen(before, after)) return before
  if (!before || !after || !conjunction(before) || !conjunction(after)) return after
  const kept = before.filter((row) => after.some((other) => isDeepStrictEqual(row, other)))
  const added = after.filter((row) => !before.some((other) => isDeepStrictEqual(row, other)))
  return [...kept, ...added]
}

const agentOf = (step: Step) =>
  typeof step === 'object' && step !== null && 'agent' in step ? String(step.agent) : undefined

const withWhen = <T extends object>(doc: T, when: Rows): T => {
  const { when: _, ...rest } = doc as T & { when?: Rows }
  return (when ? { ...rest, when } : rest) as T
}

function alignedSteps(before: PipelineDoc, after: PipelineDoc): PipelineDoc {
  const previous = new Map(
    before.do.flatMap((step) => {
      const agent = agentOf(step)
      return agent ? [[agent, step as Step & { when?: Rows }] as const] : []
    }),
  )
  const matched = after.do.map((step) => {
    const agent = agentOf(step)
    return agent ? previous.get(agent) : undefined
  })
  // Cada paso corre cuando corría: el `when` de la pipeline y el de cada paso quedan como estaban,
  // aunque el compilado reparta las condiciones de otra forma entre los dos.
  const same = after.do.every((step, index) => {
    const old = matched[index]
    return (
      old &&
      isDeepStrictEqual(
        effectiveWhen(before.when, old.when),
        effectiveWhen(after.when, (step as { when?: Rows }).when),
      )
    )
  })
  if (same) {
    return withWhen(
      {
        ...after,
        do: after.do.map((step, index) => withWhen(step as object, matched[index]?.when) as Step),
      },
      before.when,
    )
  }
  return withWhen(
    {
      ...after,
      do: after.do.map((step, index) => {
        const old = matched[index]
        const own = (step as { when?: Rows }).when
        return (old ? withWhen(step as object, alignedWhen(old.when, own)) : step) as Step
      }),
    },
    alignedWhen(before.when, after.when),
  )
}

export function alignedPipeline(before: PipelineDoc, after: PipelineDoc): PipelineDoc {
  let doc = alignedSteps(before, after)
  if (isDeepStrictEqual(new Set(before.on), new Set(doc.on))) doc = { ...doc, on: before.on }
  const firstMatch = (of: PipelineDoc) => of.firstMatch === true && of.do.length > 1
  if (firstMatch(before) === firstMatch(doc)) {
    const { firstMatch: _, ...rest } = doc
    doc = before.firstMatch === undefined ? rest : { ...rest, firstMatch: before.firstMatch }
  }
  return doc
}

export function alignedAgent(before: AgentDoc, after: AgentDoc): AgentDoc {
  let doc = after
  if (doc.when && sameWhen(before.when, doc.when)) doc = withWhen(doc, before.when)
  if (doc.actions) {
    const written = new Map(
      (before.actions ?? []).flatMap((entry) =>
        typeof entry !== 'string' && Object.keys(entry).length === 1 ? [[entry.action, entry]] : [],
      ),
    )
    doc = {
      ...doc,
      actions: doc.actions.map((entry) =>
        typeof entry === 'string' ? (written.get(entry) ?? entry) : entry,
      ),
    }
  }
  if (doc.routes && before.routes) {
    const previous = before.routes
    doc = {
      ...doc,
      routes: Object.fromEntries(
        Object.entries(doc.routes).map(([name, route]) => {
          const old = previous[name]
          const same = old && isDeepStrictEqual(routeSteps(old.to), routeSteps(route.to))
          return [name, same ? { ...route, to: old.to } : route]
        }),
      ),
    }
  }
  return doc
}
