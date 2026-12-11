import { z } from 'zod'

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
