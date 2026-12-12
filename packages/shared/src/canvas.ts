import { z } from 'zod'
import { CardConditionSchema } from './flows.js'
import { PipelineDecisionSchema } from './inbox.js'

/**
 * El lienzo de eventos (`/eventos` en la web): los tipos de evento que conoce el runner, el
 * esquema de cada uno (declarado o inferido de sus muestras) y las pipelines que se arman sobre
 * ellos sin YAML. Es el contrato de `/api/events/*` y `/api/canvas/*`.
 */

export const SCHEMA_FIELD_TYPES = ['string', 'number', 'boolean', 'list', 'object', 'null'] as const

export const SchemaFieldSchema = z.object({
  /** Ruta punteada sobre el payload, como la escribe un `when` (`comment.body`). */
  path: z.string(),
  type: z.enum(SCHEMA_FIELD_TYPES),
  label: z.string().optional(),
  /** Valores vistos (inferido) o posibles (declarado), si son pocos. */
  values: z.array(z.string()).optional(),
  /** No vino en todas las muestras, o el declarado dice que puede faltar. */
  optional: z.boolean().optional(),
})
export type SchemaField = z.infer<typeof SchemaFieldSchema>

export const EventSchemaSchema = z.object({
  type: z.string(),
  /** De dónde sale: el catálogo declarado, las muestras, o ninguno (todavía no llegó nada). */
  source: z.enum(['declared', 'inferred', 'none']),
  /** Cuántas muestras se usaron para inferirlo. */
  samples: z.number().int(),
  fields: z.array(SchemaFieldSchema),
})
export type EventSchema = z.infer<typeof EventSchemaSchema>

export const EVENT_TYPE_ORIGINS = ['seen', 'declared', 'known'] as const

export const EventTypeInfoSchema = z.object({
  type: z.string(),
  label: z.string().optional(),
  /** `seen`: llegó al runner; `declared`: está en el catálogo; `known`: un crudo de GitHub o
   *  Slack que el runner sabe recibir aunque todavía no llegó. */
  origins: z.array(z.enum(EVENT_TYPE_ORIGINS)),
  samples: z.number().int(),
})
export type EventTypeInfo = z.infer<typeof EventTypeInfoSchema>

export const EventTypesResponseSchema = z.object({ types: z.array(EventTypeInfoSchema) })

export const EventSampleSchema = z.object({
  eventId: z.string(),
  recordedAt: z.string(),
  payload: z.record(z.string(), z.unknown()),
})
export type EventSampleInfo = z.infer<typeof EventSampleSchema>

export const EventSamplesResponseSchema = z.object({ samples: z.array(EventSampleSchema) })

/** Un paso de una pipeline del lienzo: una acción del catálogo con su input, o emitir un evento. */
export const CanvasStepSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('action'),
    /** El id de la acción en el catálogo del runner (`GET /api/catalog/actions`). */
    action: z.string().min(1),
    /** Su input: valores fijos o plantillas `{{campo}}` sobre el payload del evento. */
    with: z.record(z.string(), z.unknown()).default({}),
  }),
  z.object({
    kind: z.literal('emit'),
    type: z.string().min(1),
    payload: z.record(z.string(), z.unknown()).optional(),
  }),
])
export type CanvasStep = z.infer<typeof CanvasStepSchema>

export const CanvasPipelineInputSchema = z.object({
  name: z.string().min(1),
  /** El tipo de evento que la dispara (`github.issue_comment`). */
  on: z.string().min(1),
  /** Las condiciones guardadas que usa (`not-echo`), antes de su `when`. */
  uses: z.array(z.string().min(1)).default([]),
  when: z.array(CardConditionSchema).default([]),
  steps: z.array(CanvasStepSchema).min(1),
  /** Sólo las activas corren; una nueva arranca apagada. */
  enabled: z.boolean().default(false),
})
export type CanvasPipelineInput = z.input<typeof CanvasPipelineInputSchema>

export const CanvasPipelineSchema = CanvasPipelineInputSchema.extend({
  id: z.string(),
  created_at: z.string(),
  updated_at: z.string(),
})
export type CanvasPipeline = z.infer<typeof CanvasPipelineSchema>

export const CanvasPipelinesResponseSchema = z.object({
  pipelines: z.array(CanvasPipelineSchema),
  /** El runner las guarda en memoria: se pierden al relanzarlo. */
  in_memory: z.boolean().default(false),
})

/**
 * Una condición con nombre que una pipeline usa por id («No es eco»): se expande al cargar, así
 * el engine no la conoce. Su `when` puede leer `{{runner.bot}}`; `proposed`, lo que todavía no
 * corre y la web muestra deshabilitado.
 */
export const SavedConditionSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  description: z.string(),
  when: z.array(CardConditionSchema).min(1),
  proposed: z.array(z.object({ label: z.string(), detail: z.string() })).default([]),
})
export type SavedCondition = z.infer<typeof SavedConditionSchema>

export const SavedConditionsResponseSchema = z.object({
  conditions: z.array(SavedConditionSchema),
  /** El login del runner en GitHub (`{{runner.bot}}`), si lo sabe: la prueba en seco lo usa. */
  bot: z.string().optional(),
})

/** Dónde sirve una acción: `raw`, en un paso sobre el crudo; `task`, sólo después de
 *  `resolve_task` (necesita el payload de una task); `agent`, sólo dentro de un agente (su
 *  worktree, o el asistente de la web). */
export const ACTION_USES = ['raw', 'task', 'agent'] as const

/** Una acción del catálogo del runner, con su input como JSON Schema: de ahí la web arma el
 *  formulario de un paso (`SchemaForm`). */
export const CatalogActionSchema = z.object({
  id: z.string(),
  description: z.string(),
  input: z.record(z.string(), z.unknown()),
  /** Cambia algo afuera (su `sideEffects`); las que no lo declaran, escriben. */
  writes: z.boolean().default(true),
  use: z.enum(ACTION_USES).default('raw'),
  /** Lo que necesita para correr, dicho para una persona tras «requiere» («un issue o PR»). */
  needs: z.array(z.string()).default([]),
})
export type CatalogAction = z.infer<typeof CatalogActionSchema>

export const CatalogActionsResponseSchema = z.object({ actions: z.array(CatalogActionSchema) })

/** Un evento en el que el engine decidió sobre una pipeline del lienzo: si corrió o por qué no
 *  (con las condiciones guardadas dichas por su nombre: «no cumple: No es eco (…)»). */
export const CanvasEventSchema = z.object({
  id: z.string(),
  type: z.string(),
  occurred_at: z.string(),
  summary: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])),
  verdict: PipelineDecisionSchema.shape.verdict,
  reason: z.string().optional(),
  execution_id: z.string().optional(),
})
export type CanvasEvent = z.infer<typeof CanvasEventSchema>

export const CanvasEventsResponseSchema = z.object({ events: z.array(CanvasEventSchema) })
export type CanvasEventsResponse = z.infer<typeof CanvasEventsResponseSchema>

export type EventTypesResponse = z.infer<typeof EventTypesResponseSchema>
export type EventSamplesResponse = z.infer<typeof EventSamplesResponseSchema>
export type CanvasPipelinesResponse = z.infer<typeof CanvasPipelinesResponseSchema>
export type SavedConditionsResponse = z.infer<typeof SavedConditionsResponseSchema>
export type CatalogActionsResponse = z.infer<typeof CatalogActionsResponseSchema>
