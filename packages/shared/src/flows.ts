/**
 * Los flujos: la config simple que se edita desde la web. Un flujo agrupa repos, dice de dónde se
 * lee el estado de sus issues (el Status nativo del issue o un GitHub Project) y qué agente corre
 * en cada columna. Es la forma de configurar el runner sin escribir YAML: cada agente es una
 * plantilla del catálogo con los ajustes de ese flujo encima.
 *
 * El runner los guarda; todavía no los traduce a pipelines del engine.
 */
import { z } from 'zod'

/** De dónde sale la columna de un issue. `project`: un Project v2 de la organización. */
export const FlowSourceSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('issue_status') }),
  z.object({
    kind: z.literal('project'),
    owner: z.string().min(1),
    number: z.number().int().positive(),
  }),
])
export type FlowSource = z.infer<typeof FlowSourceSchema>
export type FlowSourceKind = FlowSource['kind']

/** Cuándo corre un agente además de llegar a su columna. */
export const FlowConditionSchema = z.discriminatedUnion('op', [
  z.object({ op: z.literal('always') }),
  z.object({ op: z.literal('has_label'), label: z.string().min(1) }),
  z.object({ op: z.literal('lacks_label'), label: z.string().min(1) }),
])
export type FlowCondition = z.infer<typeof FlowConditionSchema>

/** El id de un agente propio del flujo (no del catálogo): `custom-<n>`. Lleva nombre e
 *  instrucciones propias, porque no hay plantilla de donde sacarlas. */
export const CUSTOM_AGENT_PREFIX = 'custom-'

export const FlowAgentSchema = z.object({
  /** El id del agente en el catálogo (`refiner`, `implementer`…) o uno propio (`custom-<n>`). */
  agent: z.string().min(1),
  /** El nombre de un agente propio. Los del catálogo usan el suyo. */
  name: z.string().trim().min(1).max(40).optional(),
  enabled: z.boolean(),
  /** La columna donde corre: el id de una columna de la fuente del flujo. */
  column: z.string().min(1),
  condition: FlowConditionSchema,
  model: z.string().min(1),
  /** Las instrucciones propias del flujo. Sin ellas, las de la plantilla. */
  prompt: z.string().nullable(),
  budget_usd: z.number().positive().max(100),
  max_tries: z.number().int().min(1).max(10),
})
export type FlowAgent = z.infer<typeof FlowAgentSchema>

/** Lo que hace el flujo con la actividad de un PR. */
export const FlowPrRulesSchema = z.object({
  ci_failed: z.boolean(),
  changes_requested: z.boolean(),
  mention: z.boolean(),
})
export type FlowPrRules = z.infer<typeof FlowPrRulesSchema>

/** Lo que manda la web al crear o guardar un flujo. */
export const FlowInputSchema = z.object({
  name: z.string().trim().min(1).max(60),
  paused: z.boolean(),
  /** `owner/repo`. Un repo está en un solo flujo. */
  repos: z.array(z.string().regex(/^[^/\s]+\/[^/\s]+$/)),
  source: FlowSourceSchema,
  template: z.string().min(1),
  agents: z.array(FlowAgentSchema),
  pr_rules: FlowPrRulesSchema,
})
export type FlowInput = z.infer<typeof FlowInputSchema>

export const FlowSchema = FlowInputSchema.extend({
  id: z.string(),
  created_at: z.string(),
  updated_at: z.string(),
})
export type Flow = z.infer<typeof FlowSchema>

export const FlowColumnSchema = z.object({
  id: z.string(),
  name: z.string(),
  /** Si un agente puede correr ahí. Backlog y Done, no. */
  runs_agents: z.boolean(),
})
export type FlowColumn = z.infer<typeof FlowColumnSchema>

export const FlowCatalogAgentSchema = z.object({
  id: z.string(),
  name: z.string(),
  /** Qué hace, en una línea. */
  does: z.string(),
  default_model: z.string(),
  default_prompt: z.string(),
  default_budget_usd: z.number(),
  default_condition: FlowConditionSchema,
  /** La columna que le toca con cada fuente: al cambiar de fuente, el agente se mueve ahí. Para
   *  un Project es un nombre de columna; si el Project no la tiene, va a la primera que corre. */
  default_column: z.object({ issue_status: z.string(), project: z.string() }),
})
export type FlowCatalogAgent = z.infer<typeof FlowCatalogAgentSchema>

export const FlowTemplateSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string(),
  agents: z.array(z.string()),
})
export type FlowTemplate = z.infer<typeof FlowTemplateSchema>

export const FlowModelSchema = z.object({ id: z.string(), name: z.string(), note: z.string() })
export type FlowModel = z.infer<typeof FlowModelSchema>

/** Un Project v2 que el runner ya lee, con sus columnas. */
export const FlowProjectSchema = z.object({
  owner: z.string(),
  number: z.number(),
  title: z.string(),
  columns: z.array(FlowColumnSchema),
})
export type FlowProject = z.infer<typeof FlowProjectSchema>

/** Con qué se arma un flujo: lo fijo (plantillas, agentes, modelos) y lo de este runner. */
export const FlowCatalogSchema = z.object({
  templates: z.array(FlowTemplateSchema),
  agents: z.array(FlowCatalogAgentSchema),
  models: z.array(FlowModelSchema),
  issue_status_columns: z.array(FlowColumnSchema),
  projects: z.array(FlowProjectSchema),
  /** Los repos que el runner ve (`owner/repo`). */
  repos: z.array(z.string()),
})
export type FlowCatalog = z.infer<typeof FlowCatalogSchema>

export const FlowsResponseSchema = z.object({
  flows: z.array(FlowSchema),
  catalog: FlowCatalogSchema,
})
export type FlowsResponse = z.infer<typeof FlowsResponseSchema>

/**
 * La GitHub App: quien la instala entra con su login de GitHub y configura los flujos de cada
 * instalación (una organización o una cuenta) desde la página de config, sin token del runner.
 */

/** `POST /api/app/auth/token`: el `code` que GitHub dejó en el callback, a cambio del token. */
export const AppTokenRequestSchema = z.object({
  code: z.string().min(1),
  redirect_uri: z.string().url(),
})
export type AppTokenRequest = z.infer<typeof AppTokenRequestSchema>

export const AppTokenSchema = z.object({
  access_token: z.string(),
  /** Segundos hasta que vence (el token de usuario de una GitHub App dura 8 h). */
  expires_in: z.number().optional(),
  refresh_token: z.string().optional(),
  login: z.string(),
})
export type AppToken = z.infer<typeof AppTokenSchema>

export const AppInstallationSchema = z.object({
  id: z.number(),
  account: z.string(),
  account_type: z.enum(['Organization', 'User']),
  /** Si quien pregunta puede editar sus flujos: admin de la organización, o la cuenta misma. */
  can_admin: z.boolean(),
})
export type AppInstallation = z.infer<typeof AppInstallationSchema>

export const AppInstallationsResponseSchema = z.object({
  login: z.string(),
  installations: z.array(AppInstallationSchema),
})
export type AppInstallationsResponse = z.infer<typeof AppInstallationsResponseSchema>
