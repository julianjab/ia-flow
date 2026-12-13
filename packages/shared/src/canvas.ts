import { z } from 'zod'
import { CardConditionSchema } from './flows.js'
import { EventLogEntrySchema, PipelineDecisionSchema } from './inbox.js'

/**
 * El lienzo de eventos (`/eventos` en la web): los tipos de evento que conoce el runner, el
 * esquema de cada uno (declarado o inferido de sus muestras) y las pipelines que se arman sobre
 * ellos sin YAML. Es el contrato de `/api/events/*` y `/api/canvas/*`.
 */

/** `mixed`: en las muestras vino con más de un tipo (un número a veces, un texto otras). */
export const SCHEMA_FIELD_TYPES = [
  'string',
  'number',
  'boolean',
  'list',
  'object',
  'null',
  'mixed',
] as const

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

/** Una versión del esquema inferido de un tipo: la unión de los campos de sus últimas muestras.
 *  Cambia cuando aparece un campo o cuando uno ya no viene en ninguna de ellas. */
export const EventSchemaVersionSchema = z.object({
  version: z.number().int().min(1),
  /** Desde cuándo rige (la muestra que la abrió). */
  since: z.string(),
  /** Las rutas que entraron y las que salieron respecto de la anterior (en la 1, todas entran). */
  added: z.array(z.string()),
  removed: z.array(z.string()),
  fields: z.array(SchemaFieldSchema),
})
export type EventSchemaVersion = z.infer<typeof EventSchemaVersionSchema>

export const EventSchemaSchema = z.object({
  type: z.string(),
  /** De dónde sale: el catálogo declarado, las muestras, o ninguno (todavía no llegó nada). */
  source: z.enum(['declared', 'inferred', 'none']),
  /** Cuántas muestras se usaron para inferirlo. */
  samples: z.number().int(),
  fields: z.array(SchemaFieldSchema),
  /** La versión del registro de lo inferido, si el tipo tiene muestras: número y qué cambió. */
  version: EventSchemaVersionSchema.omit({ fields: true }).optional(),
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

const ActionStep = z.object({
  kind: z.literal('action'),
  /** El id de la acción en el catálogo del runner (`GET /api/catalog/actions`). */
  action: z.string().min(1),
  /** Su input: valores fijos o plantillas `{{campo}}` sobre el payload del evento. */
  with: z.record(z.string(), z.unknown()).default({}),
})

const EmitStep = z.object({
  kind: z.literal('emit'),
  type: z.string().min(1),
  payload: z.record(z.string(), z.unknown()).optional(),
})

/** Una entrada visible en «Lo que llegó»; el texto admite `{{campo}}`. */
const LogStep = z.object({ kind: z.literal('log'), text: z.string().min(1) })

/** No hacer nada, pero que quede dicho: «ignorado por ok» (o «por error», en `on_error`). */
const IgnoreStep = z.object({ kind: z.literal('ignore') })

export const HTTP_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const

/**
 * Un request. La URL lleva el host escrito y `{{campo}}` sólo después. Con `sign`, va firmado con
 * el secreto de esa fuente de webhook del runner (la misma firma que verifica `/hooks`): el
 * secreto nunca aparece en la pipeline.
 */
const HttpStep = z.object({
  kind: z.literal('http'),
  url: z.string().min(1),
  method: z.enum(HTTP_METHODS).default('POST'),
  headers: z.record(z.string(), z.string()).optional(),
  /** Un objeto con `{{campo}}` en sus valores. */
  body: z.record(z.string(), z.unknown()).optional(),
  sign: z.object({ source: z.string().min(1) }).optional(),
})

/** El valor de un parámetro de una condición guardada o de una acción compuesta: un texto, un
 *  número o una lista de textos («país ∈ [CO, MX]»). */
export const ConditionParamValueSchema = z.union([z.string(), z.number(), z.array(z.string())])
export type ConditionParamValue = z.infer<typeof ConditionParamValueSchema>

/** Un paso de una acción compuesta: todo paso menos un agente y menos otra compuesta. */
export const CompositeStepSchema = z.discriminatedUnion('kind', [
  ActionStep,
  EmitStep,
  LogStep,
  IgnoreStep,
  HttpStep,
])
export type CompositeStep = z.infer<typeof CompositeStepSchema>

/** Una acción compuesta de la org usada en una pipeline (`canvas/actions`), con los valores de
 *  sus parámetros: se expande al cargar, como una condición guardada. */
const CompositeUseStep = z.object({
  kind: z.literal('composite'),
  id: z.string().min(1),
  with: z.record(z.string(), ConditionParamValueSchema).default({}),
})

/** Lo que corre una salida de un agente, `on_error` o `on_exhausted`: todo paso menos un agente. */
export const CanvasLeafStepSchema = z.discriminatedUnion('kind', [
  ActionStep,
  EmitStep,
  LogStep,
  IgnoreStep,
  HttpStep,
  CompositeUseStep,
])
export type CanvasLeafStep = z.infer<typeof CanvasLeafStepSchema>

/** Una salida de un agente del lienzo: el agente la elige (`submit_<name>`) leyendo `when`, y
 *  corren sus pasos. Sin pasos, termina ahí. */
export const CanvasAgentExitSchema = z.object({
  name: z.string().regex(/^[a-z][a-z0-9_]*$/, 'minúsculas, dígitos y _; empieza con una letra'),
  /** Cuándo la elige, dicho para el agente. */
  when: z.string().default(''),
  steps: z.array(CanvasLeafStepSchema).default([]),
})
export type CanvasAgentExit = z.infer<typeof CanvasAgentExitSchema>

/** Un agente escrito en la pipeline: su prompt lee el evento con `{{campo}}`, y termina eligiendo
 *  una de sus salidas. Sin `provider`, el del runner. */
const AgentStep = z.object({
  kind: z.literal('agent'),
  prompt: z.string().trim().min(1),
  provider: z.string().min(1).optional(),
  exits: z
    .array(CanvasAgentExitSchema)
    .min(1)
    .refine(
      (exits) => new Set(exits.map((exit) => exit.name)).size === exits.length,
      'dos salidas con el mismo nombre',
    ),
})

/** Un paso de una pipeline del lienzo: una acción del catálogo con su input, emitir un evento, un
 *  request, un agente con sus salidas, o una salida que sólo deja dicho algo (`log`, `ignore`). */
export const CanvasStepSchema = z.discriminatedUnion('kind', [
  ActionStep,
  EmitStep,
  LogStep,
  IgnoreStep,
  HttpStep,
  CompositeUseStep,
  AgentStep,
])
export type CanvasStep = z.infer<typeof CanvasStepSchema>

/**
 * Los topes de la cadena de eventos que abre un crudo (su origin): la profundidad más honda que
 * corre (0 = sólo el crudo) y los USD estimados que puede gastar. Sin una clave, sin tope (en la
 * org) o el de la org (en una pipeline).
 */
export const CanvasLimitsSchema = z.object({
  max_depth: z.number().int().nonnegative().optional(),
  max_cost_per_origin: z.number().nonnegative().optional(),
})
export type CanvasLimits = z.infer<typeof CanvasLimitsSchema>

/** El tope de corridas de una pipeline por su clave (`max_runs` del engine). */
export const CanvasMaxRunsSchema = z.object({
  max: z.number().int().min(1),
  on_exhausted: z.array(CanvasLeafStepSchema).default([]),
})
export type CanvasMaxRuns = z.infer<typeof CanvasMaxRunsSchema>

/** Los ajustes del lienzo de la org: hoy, sus topes. Los edita un admin en /eventos. */
export const CanvasSettingsSchema = z.object({
  limits: CanvasLimitsSchema.default({}),
})
export type CanvasSettings = z.infer<typeof CanvasSettingsSchema>

/** Una condición guardada que usa una pipeline: por id (`not-echo`), o con los valores de sus
 *  parámetros (`{ id: pais-en, with: { paises: [CO, MX] } }`). */
export const CanvasUseSchema = z.union([
  z.string().min(1),
  z.object({
    id: z.string().min(1),
    with: z.record(z.string(), ConditionParamValueSchema).default({}),
  }),
])
export type CanvasUse = z.infer<typeof CanvasUseSchema>

/** El id de una condición usada, se haya escrito como texto o con parámetros. */
export const canvasUseId = (use: CanvasUse): string => (typeof use === 'string' ? use : use.id)

/** Un tipo que una pipeline declara que emite (`acme.lead.qualified`) y sus campos. */
export const CanvasEmitSchema = z.object({
  type: z.string().min(1),
  fields: z.array(SchemaFieldSchema).default([]),
})
export type CanvasEmit = z.infer<typeof CanvasEmitSchema>

/** El nombre de una entrada de la pipeline (`{{input.<nombre>}}`); la web valida con la misma. */
export const INPUT_NAME = /^[a-z][a-z0-9_]*$/
const INPUT_PATH = /^[A-Za-z_][\w.]*$/

export const CanvasPipelineInputSchema = z.object({
  name: z.string().min(1),
  /** El tipo de evento que la dispara (`github.issue_comment`). */
  on: z.string().min(1),
  /**
   * Su entrada: nombre → ruta punteada del payload (`pais ← lead.pais`). Un paso lee
   * `{{input.pais}}` y al cargar se vuelve `{{lead.pais}}`: el mismo prompt o la misma acción
   * sirve a eventos distintos.
   */
  inputs: z
    .record(
      z.string().regex(INPUT_NAME, 'minúsculas, dígitos y _; empieza con una letra'),
      z.string().regex(INPUT_PATH, 'una ruta del payload (lead.pais), sin llaves'),
    )
    .default({}),
  /**
   * Los repos (`owner/nombre`) a los que se acota (T45): corre sólo con eventos de GitHub de esos
   * repos. Sin ellos (o vacío): de todos. Al cargar se vuelve la primera fila de su `when`.
   */
  repos: z.array(z.string().regex(/^[\w.-]+\/[\w.-]+$/, 'owner/nombre')).optional(),
  /** Las condiciones guardadas que usa (`not-echo`, o con parámetros), antes de su `when`. */
  uses: z.array(CanvasUseSchema).default([]),
  when: z.array(CardConditionSchema).default([]),
  steps: z.array(CanvasStepSchema).min(1),
  /** La salida «error»: lo que corre si un paso falla (un `log`, `ignore`, una acción). Vacío, el
   *  error queda como error. */
  on_error: z.array(CanvasLeafStepSchema).default([]),
  /** Los tipos que emite, con sus campos: entran al catálogo de eventos antes de su primera
   *  muestra, y su esquema es el declarado. */
  emits: z.array(CanvasEmitSchema).default([]),
  /** Sus topes, en vez de los de la org: una clave ausente usa la de la org. */
  limits: CanvasLimitsSchema.optional(),
  /**
   * Qué eventos son «la misma cosa» (`{{issue.number}}`, `{{lead_id}}`): una plantilla sobre el
   * payload. Los de la misma clave corren de a uno, en orden, y cuentan juntos para `max_runs`.
   * Sin ella, cada evento corre por su cuenta.
   */
  key: z.string().trim().min(1).optional(),
  /** Cuántas veces corre por clave; pasado el tope corre `on_exhausted` (vacío: una nota en «Lo
   *  que llegó»). Necesita `key`: sin ella no hay qué contar y no se guarda. */
  max_runs: CanvasMaxRunsSchema.optional(),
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
 * corre y la web muestra deshabilitado; `caveats`, sus límites conocidos.
 */
export const CONDITION_PARAM_TYPES = ['text', 'number', 'list'] as const

/** Un parámetro de una condición guardada: su `when` lo lee como `{{params.<name>}}`, y la web arma
 *  su control con el tipo. Sin `default`, quien la usa tiene que darle un valor. */
export const ConditionParamSchema = z.object({
  name: z.string().regex(/^[a-z][a-z0-9_]*$/, 'minúsculas, dígitos y _; empieza con una letra'),
  label: z.string().min(1),
  type: z.enum(CONDITION_PARAM_TYPES),
  default: ConditionParamValueSchema.optional(),
})
export type ConditionParam = z.infer<typeof ConditionParamSchema>

/** Lo que se edita de una condición guardada desde la web. */
export const SavedConditionInputSchema = z.object({
  id: z.string().regex(/^[a-z][a-z0-9-]*$/, 'minúsculas, dígitos y guiones; empieza con una letra'),
  name: z.string().min(1),
  description: z.string().default(''),
  when: z.array(CardConditionSchema).min(1),
  params: z.array(ConditionParamSchema).default([]),
})
export type SavedConditionInput = z.infer<typeof SavedConditionInputSchema>

export const SavedConditionSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  description: z.string(),
  when: z.array(CardConditionSchema).min(1),
  params: z.array(ConditionParamSchema).default([]),
  proposed: z.array(z.object({ label: z.string(), detail: z.string() })).default([]),
  /** Lo que la condición no alcanza a ver (un límite conocido): la web lo avisa al abrirla. */
  caveats: z.array(z.string()).default([]),
  /** La trae el runner (`not-echo`): se edita, pero no se borra. */
  seeded: z.boolean().default(false),
})
export type SavedCondition = z.infer<typeof SavedConditionSchema>

/** Una condición guardada con las pipelines que la usan: «se usa en N» antes de guardar. */
export const SavedConditionUsageSchema = SavedConditionSchema.extend({
  used_by: z.array(z.object({ id: z.string(), name: z.string() })).default([]),
})
export type SavedConditionUsage = z.infer<typeof SavedConditionUsageSchema>

export const SavedConditionsResponseSchema = z.object({
  conditions: z.array(SavedConditionUsageSchema),
  /** El login del runner en GitHub (`{{runner.bot}}`), si lo sabe: la prueba en seco lo usa. */
  bot: z.string().optional(),
})

/** Lo que se edita de una acción compuesta («avisar y anotar»): una secuencia de pasos con
 *  nombre, cuyos parámetros leen sus pasos como `{{params.<name>}}`. */
export const CompositeActionInputSchema = z.object({
  id: SavedConditionInputSchema.shape.id,
  name: z.string().min(1),
  description: z.string().default(''),
  params: z.array(ConditionParamSchema).default([]),
  steps: z.array(CompositeStepSchema).min(1),
})
export type CompositeActionInput = z.input<typeof CompositeActionInputSchema>
export type CompositeAction = z.infer<typeof CompositeActionInputSchema>

/** Una acción compuesta con las pipelines que la usan: «se usa en N» antes de guardar. */
export const CompositeActionUsageSchema = CompositeActionInputSchema.extend({
  used_by: z.array(z.object({ id: z.string(), name: z.string() })).default([]),
})
export type CompositeActionUsage = z.infer<typeof CompositeActionUsageSchema>

export const CompositeActionsResponseSchema = z.object({
  actions: z.array(CompositeActionUsageSchema),
})
export type CompositeActionsResponse = z.infer<typeof CompositeActionsResponseSchema>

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

export const CatalogActionsResponseSchema = z.object({
  actions: z.array(CatalogActionSchema),
  /** Los providers con que puede correr un agente del lienzo; el primero es el default. */
  providers: z.array(z.string()).default([]),
  /** Los repos (`owner/nombre`) de la instalación: a cuáles se puede acotar una pipeline (T45). */
  repos: z.array(z.string()).default([]),
})

/** Un evento en el que el engine decidió sobre una pipeline del lienzo: si corrió o por qué no
 *  (con las condiciones guardadas dichas por su nombre: «no cumple: No es eco (…)»). */
export const CanvasEventSchema = z.object({
  id: z.string(),
  type: z.string(),
  occurred_at: z.string(),
  summary: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])),
  verdict: PipelineDecisionSchema.shape.verdict,
  reason: z.string().optional(),
  /** Lo que dejó dicho su corrida (`log`, `ignore`). */
  notes: PipelineDecisionSchema.shape.notes,
  execution_id: z.string().optional(),
  /** El linaje: el crudo que abrió su cadena, de qué evento derivó y a qué profundidad. */
  origin_id: z.string().optional(),
  parent_id: z.string().optional(),
  depth: z.number().int().default(0),
})
export type CanvasEvent = z.infer<typeof CanvasEventSchema>

/** La cadena entera de un origin: el crudo, lo que derivó de él (en orden) y lo que gastó. */
export const CanvasChainSchema = z.object({
  origin_id: z.string(),
  events: z.array(EventLogEntrySchema),
  /** USD estimados de las ejecuciones de la cadena (0 si no corrió ningún agente). */
  cost_usd: z.number(),
})
export type CanvasChain = z.infer<typeof CanvasChainSchema>

export const CanvasEventsResponseSchema = z.object({ events: z.array(CanvasEventSchema) })
export type CanvasEventsResponse = z.infer<typeof CanvasEventsResponseSchema>

export type EventTypesResponse = z.infer<typeof EventTypesResponseSchema>
export type EventSamplesResponse = z.infer<typeof EventSamplesResponseSchema>
export type CanvasPipelinesResponse = z.infer<typeof CanvasPipelinesResponseSchema>
export type SavedConditionsResponse = z.infer<typeof SavedConditionsResponseSchema>
export type CatalogActionsResponse = z.infer<typeof CatalogActionsResponseSchema>
