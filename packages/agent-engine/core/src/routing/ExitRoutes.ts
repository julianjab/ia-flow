import { z } from 'zod'
import type { ToolInputSchema } from '../agent/SchemaTool.js'
import type { Runnable } from '../pipeline/Runnable.js'

/** Destino "no hacer nada más": la salida termina el recorrido ahí. */
export const END: unique symbol = Symbol.for('agent-engine.END')
export type RouteTarget = Runnable | typeof END
export type RouteTo = RouteTarget | RouteTarget[]

/**
 * Una salida de un agente. `when` es lo que el modelo lee para elegirla (viaja como descripción
 * de la tool `submit_<salida>`); `to` es qué pasos corren si la elige, en orden. Una salida sin
 * `to` es sólo VOCABULARIO: el agente sabe qué significa pero no a dónde lleva, y cada pipeline
 * que lo use tiene que ponerle destino (ej. `comment-triage.actionable`).
 */
export interface ExitRoute {
  when?: string
  to?: RouteTo
  /** Reporte de cierre sólo para esta salida — gana sobre el de cualquier nivel. */
  report?: Runnable | null
  /** Lo que el modelo entrega al elegir esta salida, además del input de sus destinos: campos
   *  propios de la salida, en la raíz de `submit_<salida>`. Viajan en el payload del evento
   *  `agent.<id>.<salida>` (`ExitEvents`): es lo que un flujo que la escucha lee. */
  input?: ToolInputSchema
}

/** Qué pasa si la corrida del agente tira. Lo decide el engine, nunca el modelo. */
export interface ErrorRoute {
  to?: RouteTo
  /** Input de cada destino a partir del error. */
  input?: (err: Error) => unknown
  /** Input del reporte de cierre a partir del error. Sin esto, un error no reporta. */
  report?: (err: Error) => unknown
}

/**
 * Qué pasa si interrumpen al agente (`ifRunning: 'interrupt'` de la regla que viene): en vez de
 * sus salidas corren estos pasos, con `steps.interruption` (`InterruptionReport`: por qué, y en
 * qué quedó) — típicamente un comentario. Lo decide el engine, nunca el modelo. Sin esto, el
 * agente sólo para.
 */
export interface InterruptRoute {
  to?: RouteTo
}

/** Lo que la pipeline (y el paso, y el agente) puede definir además de las salidas. */
export interface ExitDefaults {
  onError?: ErrorRoute | null
  onInterrupt?: InterruptRoute | null
  /** El paso que publica el cierre del turno (típicamente `postComment.bind({ target })`).
   *  Corre ANTES que los destinos de la salida: el siguiente agente tiene que ver ese comentario. */
  report?: Runnable | null
}

/** Lo que definen el agente (vocabulario + destinos base) y el paso (overrides). */
export interface ExitRoutes extends ExitDefaults {
  /** `null` elimina la salida (sólo a nivel paso). */
  routes?: Record<string, ExitRoute | null>
}

/** De qué nivel de la cascada sale una ruta: paso > pipeline > agente (y `exit`, el reporte
 *  propio de una salida). El proyecto no es un nivel: actúa por sus flujos (`HandlerOrigin`). */
export type RouteOrigin = 'agent' | 'pipeline' | 'step' | 'exit'

/** Quién atiende un fallo o una interrupción: un nivel de la cascada, que lo corre en la
 *  ejecución, o el proyecto, que lo corre en su flujo implícito (`project-default/<fuente>/…`). */
export type HandlerOrigin = RouteOrigin | 'project'

/** Lo que define un proyecto (los `defaults` de una fuente): qué pasa cuando un paso falla o lo
 *  interrumpen y nadie en la pipeline lo atiende. No toca las salidas. */
export type ProjectDefaults = Pick<ExitDefaults, 'onError' | 'onInterrupt'>

export interface ResolvedExit {
  name: string
  when?: string
  targets: Runnable[]
  report: Runnable | null
  /** Los campos propios de la salida (`ExitRoute.input`), si declara. */
  input?: ToolInputSchema
  origin: RouteOrigin
  reportOrigin: RouteOrigin | null
}

export interface ResolvedRoutes {
  exits: ResolvedExit[]
  /** `undefined`: ningún nivel de la cascada lo define, y lo puede atender el proyecto
   *  (`withProject`); `null`: un nivel lo cortó (`onError: null`), o nadie lo atiende. */
  onError?: { route: ErrorRoute; origin: HandlerOrigin } | null
  onInterrupt?: { route: InterruptRoute; origin: HandlerOrigin } | null
  report: { target: Runnable; origin: RouteOrigin } | null
}

export interface RouteLayers {
  pipeline?: ExitDefaults
  step?: ExitRoutes
}

/** Salida implícita de un agente que no declara ninguna: terminar y ya. */
export const DONE_EXIT = 'done'

const EXIT_NAME = /^[a-zA-Z0-9_-]{1,50}$/

export function routeTargets(to: RouteTo | undefined): Runnable[] {
  if (to === undefined) return []
  const list = Array.isArray(to) ? to : [to]
  return list.filter((target): target is Runnable => target !== END)
}

/** Primer nivel que define la clave, del más específico al más general. `null` corta: "ninguno";
 *  `undefined`: ningún nivel la define. */
function firstDefined<T>(
  layers: Array<[RouteOrigin, T | null | undefined]>,
): { value: T; origin: RouteOrigin } | null | undefined {
  for (const [origin, value] of layers) {
    if (value === undefined) continue
    return value === null ? null : { value, origin }
  }
  return undefined
}

/**
 * La cascada entera: **paso > pipeline > agente**, mezclando por clave. El proyecto no entra:
 * atiende fallos e interrupciones que nadie acá atiende (`withProject`), y por su flujo.
 *
 * - Sólo el agente crea salidas. Un override de una salida que el agente no declara es un error
 *   (un typo como `redy` tiene que romper al construir, no quedar como config muerta).
 * - Un override parcial hereda lo que no redefine: cambiar `to` conserva el `when` del agente.
 * - Toda salida termina con destino (`END` cuenta), y queda al menos una.
 * - Un agente sin salidas declaradas tiene una implícita, `done`, que termina.
 *
 * Pura y sin I/O: la usan `Agent` (para armar sus `submit_*`), `Pipeline` (para validar al
 * construirse y para saber qué correr), y `routesOf`/`explain_routes` (para mostrarlo).
 */
export function resolveRoutes(
  agentId: string,
  agent: ExitRoutes,
  layers: RouteLayers = {},
): ResolvedRoutes {
  const declared = agent.routes ?? {}
  const vocabulary = Object.keys(declared)
  const merged = new Map<string, { route: ExitRoute; origin: RouteOrigin }>()

  if (vocabulary.length === 0) {
    merged.set(DONE_EXIT, { route: { to: END }, origin: 'agent' })
  }
  for (const name of vocabulary) {
    if (!EXIT_NAME.test(name)) {
      throw new Error(
        `Agent(${agentId}): salida "${name}" inválida — sólo letras, dígitos, "_" y "-"`,
      )
    }
    const route = declared[name]
    if (route === null) {
      throw new Error(`Agent(${agentId}): "${name}" es null en el agente — sólo un paso elimina`)
    }
    merged.set(name, { route, origin: 'agent' })
  }

  for (const [name, override] of Object.entries(layers.step?.routes ?? {})) {
    const base = merged.get(name)
    if (!base) {
      throw new Error(
        `Agent(${agentId}): la pipeline sobrescribe "${name}", que el agente no declara — declaradas: ${[...merged.keys()].join(', ')}`,
      )
    }
    if (override === null) {
      merged.delete(name)
      continue
    }
    merged.set(name, {
      route: {
        when: override.when ?? base.route.when,
        to: override.to ?? base.route.to,
        report: override.report !== undefined ? override.report : base.route.report,
        input: override.input ?? base.route.input,
      },
      origin: 'step',
    })
  }

  if (merged.size === 0) {
    throw new Error(`Agent(${agentId}): la pipeline eliminó todas sus salidas`)
  }

  const report = firstDefined<Runnable>([
    ['step', layers.step?.report],
    ['pipeline', layers.pipeline?.report],
    ['agent', agent.report],
  ])

  const exits: ResolvedExit[] = [...merged].map(([name, { route, origin }]) => {
    if (route.to === undefined) {
      throw new Error(
        `Agent(${agentId}): la salida "${name}" no tiene destino — la pipeline tiene que ponérselo en routes.${agentId}.routes.${name}.to`,
      )
    }
    const exitReport =
      route.report !== undefined
        ? { value: route.report, origin: 'exit' as const }
        : report && { value: report.value, origin: report.origin }
    return {
      name,
      when: route.when,
      targets: routeTargets(route.to),
      report: exitReport?.value ?? null,
      ...(route.input ? { input: route.input } : {}),
      origin,
      reportOrigin: exitReport?.value ? exitReport.origin : null,
    }
  })

  const onError = firstDefined<ErrorRoute>([
    ['step', layers.step?.onError],
    ['pipeline', layers.pipeline?.onError],
    ['agent', agent.onError],
  ])

  const onInterrupt = firstDefined<InterruptRoute>([
    ['step', layers.step?.onInterrupt],
    ['pipeline', layers.pipeline?.onInterrupt],
    ['agent', agent.onInterrupt],
  ])

  return {
    exits,
    onError: onError && { route: onError.value, origin: onError.origin },
    onInterrupt: onInterrupt && { route: onInterrupt.value, origin: onInterrupt.origin },
    report: report ? { target: report.value, origin: report.origin } : null,
  }
}

/**
 * Las rutas que de verdad aplican: las de la cascada y, para el `onError` y el `onInterrupt` que
 * ningún nivel define (ni corta con `null`), los del proyecto, con `origin: 'project'`. Así lo ve
 * quien muestra la config, y así decide la ejecución si un fallo lo atiende el flujo del proyecto.
 */
export function withProject(routes: ResolvedRoutes, project?: ProjectDefaults): ResolvedRoutes {
  const fallback = <T>(
    own: { route: T; origin: HandlerOrigin } | null | undefined,
    route?: T | null,
  ) => (own !== undefined ? own : route ? { route, origin: 'project' as const } : null)
  return {
    ...routes,
    onError: fallback(routes.onError, project?.onError),
    onInterrupt: fallback(routes.onInterrupt, project?.onInterrupt),
  }
}

function schemaHasKeys(schema: ToolInputSchema): boolean {
  return Object.keys(schema.shape).length > 0
}

/**
 * El schema de `submit_<salida>`: `{ <campo de la salida>..., report?, <idDestino>: <input del
 * destino>, ... }`. Los campos propios de la salida (`input`) van en la raíz; un paso que no
 * acepta input, o cuyo input quedó vacío después de `bind`, no aparece. Una clave cuyo schema
 * acepta `{}` es opcional: el modelo no tiene que mandar un objeto vacío.
 */
export function submitSchemaFor(agentId: string, exit: ResolvedExit): ToolInputSchema {
  const shape: Record<string, z.ZodType> = {}
  for (const [key, field] of Object.entries(exit.input?.shape ?? {})) {
    if (key === 'report') {
      throw new Error(
        `Agent(${agentId}): la salida "${exit.name}" no puede tener un campo "report": está reservado`,
      )
    }
    shape[key] = field as z.ZodType
  }
  const add = (key: string, schema: ToolInputSchema | undefined) => {
    if (!schema || !schemaHasKeys(schema)) return
    if (key in shape) {
      throw new Error(
        `Agent(${agentId}): la salida "${exit.name}" tiene dos pasos con input bajo la clave "${key}"`,
      )
    }
    shape[key] = schema.safeParse({}).success ? schema.optional() : schema
  }
  if (exit.report) add('report', exit.report.acceptsInput())
  for (const target of exit.targets) {
    const schema = target.routeInput()
    if (!schema || !schemaHasKeys(schema)) continue
    if (!target.id) {
      throw new Error(
        `Agent(${agentId}): un destino de "${exit.name}" acepta input pero no tiene id`,
      )
    }
    if (target.id === 'report') {
      throw new Error(`Agent(${agentId}): "report" está reservado, un destino no puede usarlo`)
    }
    add(target.id, schema)
  }
  return z.strictObject(shape) as unknown as ToolInputSchema
}
