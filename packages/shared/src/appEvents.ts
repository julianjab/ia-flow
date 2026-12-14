/**
 * Probar el flujo de un ámbito sin correr nada (la App de configuración, T180 B5), bajo
 * `…/api/app/installations/:i/scopes/:kind/:id/` del runner:
 *
 *   GET  …/events/types                el catálogo de eventos de la fuente (`EventTypeList`)
 *   GET  …/events/types/:type          uno (`EventTypeInfo`)
 *   GET  …/events/types/:type/samples  sus últimos payloads de la instalación (`EventSampleList`)
 *   GET  …/catalog/actions             las acciones que la fuente puede usar (`ActionCatalog`)
 *   POST …/dry-run                     un evento contra la fuente o un borrador (`DryRunResult`)
 *   POST …/replay                      los eventos guardados del ámbito, otra vez (`ReplayResult`)
 *
 * El catálogo es una proyección del `EventCatalog` que valida los `when` de esa fuente: ningún
 * tipo aparece acá sin estar allá, ni al revés. Lo que suma (`label`, `phrase`, `origin`, las
 * muestras) es para mostrar. Los eventos de una task y sus campos están en `events.ts`.
 */
import { z } from 'zod'
import { BlockChangeSchema } from './blocks.js'

/** De dónde sale un tipo: los de una task (`events.ts`), los que publica el engine
 *  (`agent.<id>.<salida>`, `pipeline.<id>.exhausted`) o los que declara la fuente (`events/`). */
export const EventOriginSchema = z.enum(['task', 'engine', 'source'])

export const EventFieldInfoSchema = z.object({
  /** Ruta punteada sobre el payload, como la escribe un `when`. */
  path: z.string(),
  type: z.enum(['string', 'number', 'boolean', 'list', 'object']),
  label: z.string().optional(),
  /** Los valores que fija el payload (la `action` de un evento, la conclusión del CI). */
  values: z.array(z.string()).optional(),
  /** No viene siempre. */
  optional: z.boolean().optional(),
})

export const EventTypeInfoSchema = z.object({
  type: z.string(),
  origin: EventOriginSchema,
  /** Corto, para una lista: «Llega a la columna». */
  label: z.string(),
  /** Una frase para un disparador: «Cuando la tarea llega a una columna». */
  phrase: z.string(),
  /** Los campos que el catálogo declara: los que un `when` puede mirar. */
  fields: z.array(EventFieldInfoSchema),
  /** El payload trae lo que sea (un webhook crudo): cualquier campo pasa. */
  open: z.boolean(),
  /** Sólo en un tipo `open`: la forma inferida de sus muestras. Se muestra como «visto», no
   *  valida nada: para validarlo, se declara como evento propio. */
  seen_fields: z.array(EventFieldInfoSchema).optional(),
  samples_count: z.number().int().nonnegative(),
})

/** `GET …/events/types`. */
export const EventTypeListSchema = z.object({
  source_id: z.string(),
  types: z.array(EventTypeInfoSchema),
})

/** Un payload real de un evento de task de la instalación (de los últimos 20 por tipo). */
export const EventSampleSchema = z.object({
  type: z.string(),
  recorded_at: z.string(),
  payload: z.record(z.string(), z.unknown()),
})

/** `GET …/events/types/:type/samples`: del más nuevo (índice 0) al más viejo. */
export const EventSampleListSchema = z.object({
  type: z.string(),
  samples: z.array(EventSampleSchema),
})

const JsonSchema = z.record(z.string(), z.unknown())

/** Una acción que la fuente puede nombrar (`action: <id>`, `tools: [<id>]`). `input` es su JSON
 *  Schema; `null` si no se pudo convertir o si la entrada arma varias tools (`tools`). */
export const ActionInfoSchema = z.object({
  id: z.string(),
  description: z.string(),
  input: JsonSchema.nullable(),
  output: JsonSchema.optional(),
  /** Las tools que arma una entrada que arma varias. */
  tools: z.array(z.string()).optional(),
})

/** `GET …/catalog/actions`: las del runner y las de la plantilla del ámbito. */
export const ActionCatalogSchema = z.object({ actions: z.array(ActionInfoSchema) })

const Draft = z.object({ changes: z.array(BlockChangeSchema) })

/** `POST …/dry-run`: un evento a mano o una muestra guardada (`index` 0 = la más nueva), contra la
 *  fuente guardada o con un borrador aplicado (los mismos `changes` que `…/validate`). */
export const DryRunRequestSchema = z.union([
  z.object({
    event: z.object({ type: z.string().min(1), payload: z.record(z.string(), z.unknown()) }),
    draft: Draft.optional(),
  }),
  z.object({
    sample: z.object({ type: z.string().min(1), index: z.number().int().nonnegative() }),
    draft: Draft.optional(),
  }),
])

export const DryRunStepSchema = z.object({
  /** El id del paso (el del agente en un paso de agente); `''` si no tiene. */
  id: z.string(),
  type: z.enum(['agent', 'action', 'emit', 'http', 'pause', 'function', 'parallel', 'step']),
})

/** Qué haría un flujo que escucha el tipo del evento: correr (con sus pasos, en orden), no pasar
 *  su filtro (`mismatch`, con el motivo) o quedar tapado por una `exclusive`. */
export const DryRunDecisionSchema = z.object({
  flow_id: z.string(),
  name: z.string().optional(),
  verdict: z.enum(['ran', 'mismatch', 'lost_to_exclusive']),
  reason: z.string().optional(),
  steps: z.array(DryRunStepSchema).optional(),
})

export const DryRunResultSchema = z.object({
  /** Contra qué se probó. */
  against: z.enum(['saved', 'draft']),
  event: z.object({ type: z.string(), payload: z.record(z.string(), z.unknown()) }),
  /** La instalación está en «pausar todo»: hoy no correría nada, aunque `decisions` diga que sí. */
  paused: z.boolean(),
  decisions: z.array(DryRunDecisionSchema),
})

/** El tope de eventos de un replay. */
export const REPLAY_MAX_EVENTS = 1000

/** `POST …/replay`: los eventos guardados del ámbito desde `since` (default: hace 7 días), los
 *  `limit` más nuevos (default 200, tope `REPLAY_MAX_EVENTS`), contra un borrador si viene. */
export const ReplayRequestSchema = z.object({
  since: z.string().datetime({ offset: true }).optional(),
  limit: z.number().int().positive().optional(),
  draft: Draft.optional(),
})

const Verdict = DryRunDecisionSchema.shape.verdict

/** Un flujo que decide otra cosa con el mismo evento. Sin `before`, no escuchaba el evento (o no
 *  existía); sin `after`, ya no lo escucha. `reason` es el motivo de lo que cambia. */
export const ReplayFlowChangeSchema = z.object({
  flow_id: z.string(),
  before: Verdict.optional(),
  after: Verdict.optional(),
  reason: z.string().optional(),
})

/** Un evento guardado, reproducido: qué flujos corrían (`before`) y cuáles correrían (`after`). */
export const ReplayEventSchema = z.object({
  event_id: z.string(),
  type: z.string(),
  task_ref: z.string().optional(),
  occurred_at: z.string(),
  before: z.array(z.string()),
  after: z.array(z.string()),
  changed: z.boolean(),
  changes: z.array(ReplayFlowChangeSchema),
  /** Decisiones que dependen de un `whenText`: en seco no se juzgan, no cuentan como cambio. */
  indeterminate: z.number().int().nonnegative(),
})

/** Lo que cambia en los eventos guardados del ámbito. Con `against: 'saved'`, `before` es lo que
 *  se decidió de verdad y `after` la fuente guardada hoy; con `'draft'`, la guardada contra el
 *  borrador. Del más nuevo al más viejo. */
export const ReplayResultSchema = z.object({
  against: z.enum(['saved', 'draft']),
  since: z.string(),
  /** La instalación está en «pausar todo»: hoy no correría nada. */
  paused: z.boolean(),
  summary: z.object({
    /** Los reproducidos (con payload). */
    events: z.number().int().nonnegative(),
    changed: z.number().int().nonnegative(),
    unchanged: z.number().int().nonnegative(),
    /** Los que no guardaron su payload (un webhook crudo): no se pueden reproducir. */
    skipped: z.number().int().nonnegative(),
  }),
  events: z.array(ReplayEventSchema),
})

export type EventOrigin = z.infer<typeof EventOriginSchema>
export type EventFieldInfo = z.infer<typeof EventFieldInfoSchema>
export type EventTypeInfo = z.infer<typeof EventTypeInfoSchema>
export type EventTypeList = z.infer<typeof EventTypeListSchema>
export type EventSample = z.infer<typeof EventSampleSchema>
export type EventSampleList = z.infer<typeof EventSampleListSchema>
export type ActionInfo = z.infer<typeof ActionInfoSchema>
export type ActionCatalog = z.infer<typeof ActionCatalogSchema>
export type DryRunRequest = z.infer<typeof DryRunRequestSchema>
export type DryRunStep = z.infer<typeof DryRunStepSchema>
export type DryRunDecision = z.infer<typeof DryRunDecisionSchema>
export type DryRunResult = z.infer<typeof DryRunResultSchema>
export type ReplayRequest = z.infer<typeof ReplayRequestSchema>
export type ReplayFlowChange = z.infer<typeof ReplayFlowChangeSchema>
export type ReplayEvent = z.infer<typeof ReplayEventSchema>
export type ReplayResult = z.infer<typeof ReplayResultSchema>
