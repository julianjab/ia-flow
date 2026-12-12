/**
 * Las acciones compuestas de la org («avisar y anotar»): una secuencia de pasos con nombre y
 * parámetros que una pipeline usa como un paso (`{ kind: composite, id, with }`). Se expanden AL
 * CARGAR, como las condiciones guardadas: el engine ve sus pasos y no sabe que existen. Sus pasos
 * leen `{{params.x}}`: el valor que le da la pipeline o el de por defecto.
 */
import { substituteRefs } from '@ia-flow/agent-engine'
import type {
  CanvasLeafStep,
  CanvasPipeline,
  CanvasStep,
  CompositeAction,
  ConditionParamValue,
} from '@ia-flow/shared'

type CompositeUse = Extract<CanvasLeafStep, { kind: 'composite' }>

const isEmpty = (value: ConditionParamValue | undefined): boolean =>
  value === undefined || value === '' || (Array.isArray(value) && value.length === 0)

/** Los valores con que se expande: los de la pipeline sobre los de por defecto (uno vacío no
 *  cuenta, como en las condiciones). Uno sin valor rompe la carga, diciendo cuál. */
function paramValues(
  action: CompositeAction,
  given: Record<string, ConditionParamValue>,
): Record<string, ConditionParamValue> {
  const values: Record<string, ConditionParamValue> = {}
  for (const param of action.params) {
    const value = [given[param.name], param.default].find((candidate) => !isEmpty(candidate))
    if (value === undefined) {
      throw new Error(`«${action.name}» necesita un valor para «${param.label}»`)
    }
    values[param.name] = value
  }
  return values
}

/** Los pasos de una compuesta usada, con sus parámetros resueltos. */
function expandUse(use: CompositeUse, composites: readonly CompositeAction[]): CanvasLeafStep[] {
  const action = composites.find((candidate) => candidate.id === use.id)
  if (!action) throw new Error(`usa "${use.id}", que no es una acción compuesta`)
  const values = paramValues(action, use.with)
  return substituteRefs(action.steps, 'params', values, (path) => {
    throw new Error(`«${action.name}» usa {{params.${path}}}, que no declara`)
  })
}

/** Una lista de pasos con cada compuesta reemplazada por los suyos. */
export function expandLeaves(
  steps: readonly CanvasLeafStep[],
  composites: readonly CompositeAction[],
): CanvasLeafStep[] {
  return steps.flatMap((step) => (step.kind === 'composite' ? expandUse(step, composites) : [step]))
}

function expandStep(step: CanvasStep, composites: readonly CompositeAction[]): CanvasStep[] {
  if (step.kind === 'composite') return expandUse(step, composites)
  if (step.kind !== 'agent') return [step]
  return [
    {
      ...step,
      exits: step.exits.map((exit) => ({ ...exit, steps: expandLeaves(exit.steps, composites) })),
    },
  ]
}

/** La pipeline con cada compuesta expandida: en sus pasos, en las salidas de sus agentes, en
 *  `on_error` y en `on_exhausted`. Un id que no existe o un parámetro sin valor rompen la carga. */
export function expandComposites(
  pipeline: CanvasPipeline,
  composites: readonly CompositeAction[],
): CanvasPipeline {
  return {
    ...pipeline,
    steps: pipeline.steps.flatMap((step) => expandStep(step, composites)),
    on_error: expandLeaves(pipeline.on_error, composites),
    ...(pipeline.max_runs
      ? {
          max_runs: {
            ...pipeline.max_runs,
            on_exhausted: expandLeaves(pipeline.max_runs.on_exhausted, composites),
          },
        }
      : {}),
  }
}

/** Todos los pasos de una pipeline sin entrar en las compuestas: los suyos, los de las salidas
 *  de sus agentes, `on_error` y `on_exhausted`. */
export function allLeaves(pipeline: CanvasPipeline): CanvasStep[] {
  return [
    ...pipeline.steps.flatMap((step) =>
      step.kind === 'agent' ? step.exits.flatMap((exit) => exit.steps) : [step],
    ),
    ...pipeline.on_error,
    ...(pipeline.max_runs?.on_exhausted ?? []),
  ]
}

/** Las pipelines que usan una compuesta: «se usa en N». */
export function compositeUsedBy(
  id: string,
  pipelines: readonly CanvasPipeline[],
): { id: string; name: string }[] {
  return pipelines
    .filter((pipeline) =>
      allLeaves(pipeline).some((step) => step.kind === 'composite' && step.id === id),
    )
    .map((pipeline) => ({ id: pipeline.id, name: pipeline.name }))
}

const PARAM_REF = /\{\{\s*params\.([\w-]+)\s*\}\}/g

/** Lo que está mal en una compuesta antes de guardarla: un `{{params.x}}` que no declara, o dos
 *  parámetros con el mismo nombre. */
export function compositeProblems(action: CompositeAction): string[] {
  const declared = new Set(action.params.map((param) => param.name))
  const problems: string[] = []
  if (declared.size !== action.params.length) problems.push('dos parámetros con el mismo nombre')
  const used = new Set([...JSON.stringify(action.steps).matchAll(PARAM_REF)].map((m) => m[1]))
  for (const name of used) {
    if (!declared.has(name as string)) problems.push(`usa {{params.${name}}}, que no declara`)
  }
  return problems
}
