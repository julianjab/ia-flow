import { z } from 'zod'
import type { CardTrigger, EventSignal } from './events.js'

/**
 * La tarjeta de agente: un agente en un lugar del board, con cuándo corre, su brief, sus salidas,
 * qué puede usar y dónde corre. Es lo que la web edita en vez del YAML del engine; el runner la
 * lee de una config (`readCards`) y la vuelve a escribir (`compileCards`) sin cambiar lo que
 * significa. Lo que no entra queda "a mano" (`ManualPiece`): se ve, no se edita.
 *
 * El orden de las tarjetas de un lugar es la prioridad: si varias aplican al mismo evento, corre
 * la primera. Lo que la tarjeta no muestra (los filtros del eco, "Avanzado") viaja en ella tal
 * cual: la web lo conserva sin interpretarlo.
 */

const CARD_CONDITION_OPS = [
  'eq',
  'neq',
  'exists',
  'notExists',
  'in',
  'notIn',
  'contains',
  'notContains',
  'matches',
  'gt',
  'gte',
  'lt',
  'lte',
] as const

/** Una condición sobre el payload del evento (los campos de `TASK_EVENTS`), un grupo, su negación
 *  o una condición con nombre: `all` es una lista entre paréntesis, `any` se cumple con alguna,
 *  `not` niega una fila y `ref` es una condición guardada por id. La misma forma que el `when` del
 *  engine (`@ia-flow/rules`); en una tarjeta van sin `logic` (forma canónica). */
export type CardCondition =
  | {
      field: string
      op: (typeof CARD_CONDITION_OPS)[number]
      value?: unknown
      valueFrom?: string
      logic?: 'and' | 'or'
    }
  | { all: CardCondition[]; any?: never; logic?: 'and' | 'or' }
  | { any: CardCondition[]; all?: never; logic?: 'and' | 'or' }
  | { not: CardCondition; logic?: 'and' | 'or' }
  | { ref: string; logic?: 'and' | 'or' }

/** El id de una condición con nombre (`owned_task`, `not-echo`). */
export const CONDITION_ID = /^[a-z][a-z0-9_-]*$/

const CardLeafSchema = z.strictObject({
  field: z.string().min(1),
  op: z.enum(CARD_CONDITION_OPS),
  value: z.unknown().optional(),
  valueFrom: z.string().min(1).optional(),
  logic: z.enum(['and', 'or']).optional(),
})

export const CardConditionSchema: z.ZodType<CardCondition> = z.lazy(() =>
  z.union([
    CardLeafSchema,
    z.strictObject({
      all: z.array(CardConditionSchema).min(1),
      logic: z.enum(['and', 'or']).optional(),
    }),
    z.strictObject({
      any: z.array(AnyMemberSchema).min(1),
      logic: z.enum(['and', 'or']).optional(),
    }),
    z.strictObject({ not: AnyMemberSchema, logic: z.enum(['and', 'or']).optional() }),
    z.strictObject({
      ref: z.string().regex(CONDITION_ID),
      logic: z.enum(['and', 'or']).optional(),
    }),
  ]),
) as z.ZodType<CardCondition>

/** Las filas de un `any` (y la de un `not`) no llevan `logic`: alcanza con una. */
const AnyMemberSchema: z.ZodType<CardCondition> = z.lazy(() =>
  z.union([
    CardLeafSchema.omit({ logic: true }),
    z.strictObject({ all: z.array(CardConditionSchema).min(1) }),
    z.strictObject({ any: z.array(AnyMemberSchema).min(1) }),
    z.strictObject({ not: AnyMemberSchema }),
    z.strictObject({ ref: z.string().regex(CONDITION_ID) }),
  ]),
) as z.ZodType<CardCondition>

/** El criterio en lenguaje natural de un juez (`whenText`), o con sus system prompts. */
export const CardJudgeSchema = z.union([
  z.string().min(1),
  z.strictObject({
    text: z.string().min(1),
    systemPrompts: z
      .array(z.union([z.string().min(1), z.strictObject({ text: z.string().min(1) })]))
      .optional(),
  }),
])
export type CardJudge = z.infer<typeof CardJudgeSchema>

export const CardTriggerSchema = z.enum([
  'arrive',
  'created',
  'card_edited',
  'comment',
  'ci',
  'pr_review',
  'pull_request',
  'labeled',
  'unlabeled',
  'unblocked',
  'blockers_refined',
  'related_merged',
  'pr_conflict',
  'base_merged',
  'child_status_changed',
  'child_labeled',
  'child_closed',
]) satisfies z.ZodType<CardTrigger>

/** Una columna del board, o la franja de lo que corre en cualquiera (el CI rojo, un review). */
export const CardPlaceSchema = z.union([
  z.object({ column: z.string().min(1) }),
  z.object({ anywhere: z.literal(true) }),
])
export type CardPlace = z.infer<typeof CardPlaceSchema>

const ConditionsByLevel = z.object({
  pipeline: z.array(CardConditionSchema),
  step: z.array(CardConditionSchema),
})

/** Una vía por la que corre la tarjeta: una pipeline del engine y el paso que es suyo. */
export const CardRunSchema = z.object({
  /** La pipeline de la config; sin esto, una vía nueva (el runner le pone id). */
  pipeline: z.string().min(1).optional(),
  /** Su lugar entre los pasos de la pipeline: la prioridad dentro de su lugar. */
  order: z.number().int().min(0),
  triggers: z.array(CardTriggerSchema).min(1),
  /** Los eventos del engine; sin esto, los de `triggers`. */
  on: z.array(z.string().min(1)).min(1).optional(),
  /** El `when` de la pipeline y el del paso, sin la columna ni los filtros del eco. */
  conditions: ConditionsByLevel,
  /** Las condiciones usaban «o»: en la tarjeta son grupos. */
  grouped: z.boolean(),
  /** Un modelo decide si corre. */
  judge: z.object({ pipeline: CardJudgeSchema.optional(), step: CardJudgeSchema.optional() }),
  brief: z.string().optional(),
  /** Lo que la tarjeta no muestra y el runner escribe solo. */
  filters: z.object({
    /** Cómo nombra el YAML la columna: el estado de la card o el destino del cambio (`to`). */
    column: z.enum(['item.status', 'to']),
    /** Los filtros del eco leídos del YAML; sin esto, los del generador. */
    echo: ConditionsByLevel.optional(),
  }),
  /** Claves de la pipeline que la tarjeta no edita, con su valor ("Avanzado"). */
  advanced: z.record(z.string(), z.unknown()),
})
export type CardRun = z.infer<typeof CardRunSchema>

export const AgentCardSchema = z.object({
  agent: z.string().min(1),
  place: CardPlaceSchema,
  runs: z.array(CardRunSchema),
})
export type AgentCard = z.infer<typeof AgentCardSchema>

/** Qué pasa al elegir una salida, si entra en lo básico. */
export const ExitEffectSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('move'), column: z.string().min(1) }),
  z.object({ kind: z.literal('labels'), add: z.array(z.string()), remove: z.array(z.string()) }),
  z.object({ kind: z.literal('field'), field: z.string().min(1), value: z.string() }),
  z.object({ kind: z.literal('close') }),
  z.object({ kind: z.literal('agent'), agent: z.string().min(1) }),
  z.object({ kind: z.literal('slack'), with: z.record(z.string(), z.unknown()).optional() }),
  /** Publica la rama, abre o completa el PR y espera el CI; en verde o al vencer, pasa a `then`. */
  z.object({
    kind: z.literal('deliver_pr'),
    then: z.string().min(1),
    timeout: z.string().regex(/^\d+(s|m|h)$/),
  }),
  z.object({ kind: z.literal('nothing') }),
])
export type ExitEffect = z.infer<typeof ExitEffectSchema>

export const CardExitSchema = z.object({
  name: z.string().min(1),
  /** Cuándo la elige el agente: texto para el modelo, no condiciones. */
  when: z.string().optional(),
  effects: z.array(ExitEffectSchema),
  /** Por qué no es básica: `route` viaja tal cual y `effects` sólo la describe. */
  manual: z.string().optional(),
  route: z.record(z.string(), z.unknown()).optional(),
})
export type CardExit = z.infer<typeof CardExitSchema>

export const CardUseSchema = z.object({
  action: z.string().min(1),
  write: z.boolean(),
  /** Trae `with` u `options` en el YAML. */
  configured: z.boolean(),
  /** La entrada del YAML, tal cual. */
  entry: z.union([
    z.string(),
    z.strictObject({
      action: z.string().min(1),
      allowWrite: z.boolean().optional(),
      with: z.record(z.string(), z.unknown()).optional(),
      options: z.record(z.string(), z.unknown()).optional(),
    }),
  ]),
})
export type CardUse = z.infer<typeof CardUseSchema>

/** Lo que la tarjeta muestra del agente, igual en todos sus lugares. */
export const CardAgentSchema = z.object({
  id: z.string().min(1),
  prompt: z.string(),
  /** `conditional`: elige host o modelo según la task. */
  runsWhere: z.enum(['default', 'simple', 'conditional']),
  /** Dónde corre, tal como lo dice el YAML (`provider`, `providers`, `providerConfig`). */
  where: z.object({
    provider: z.string().optional(),
    providers: z.array(z.record(z.string(), z.unknown())).optional(),
    providerConfig: z.record(z.string(), z.unknown()).optional(),
  }),
  allowWrites: z.boolean().optional(),
  uses: z.array(CardUseSchema),
  exits: z.array(CardExitSchema),
  /** Claves del agente fuera de las cinco secciones, con su valor ("Avanzado"). */
  advanced: z.record(z.string(), z.unknown()),
})
export type CardAgent = z.infer<typeof CardAgentSchema>

/** Una pieza de la config que no entra como tarjeta: se ve, no se edita. */
export const ManualPieceSchema = z.object({
  kind: z.enum(['pipeline', 'agent']),
  id: z.string(),
  reasons: z.array(z.string()),
})
export type ManualPiece = z.infer<typeof ManualPieceSchema>

/** Una config leída como tarjetas. */
export const ReadCardsSchema = z.object({
  cards: z.array(AgentCardSchema),
  agents: z.array(CardAgentSchema),
  manual: z.array(ManualPieceSchema),
})
export type ReadCards = z.infer<typeof ReadCardsSchema>

/**
 * Los flujos: la config que se edita desde la web. Un flujo agrupa repos, dice de dónde se lee el
 * estado de sus issues (el Status nativo del issue o un GitHub Project) y qué tarjetas de agente
 * corren en su board. Es la forma de configurar el runner sin escribir YAML.
 *
 * El runner los guarda; `compileCards` los traduce a agentes y pipelines del engine al proponer
 * el PR al repo de config.
 */

/** De dónde sale la columna de un issue. `issue_status`: las cinco columnas de siempre, en labels
 *  `status:` de cada issue (un board `kind: issues` con esas columnas). `issues`: un board de
 *  issues que el runner ya tiene, con sus columnas (`project` es el proyecto de su config).
 *  `project`: un Project v2 de la organización. */
export const FlowSourceSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('issue_status') }),
  z.object({ kind: z.literal('issues'), project: z.string().min(1) }),
  z.object({
    kind: z.literal('project'),
    owner: z.string().min(1),
    number: z.number().int().positive(),
  }),
])
export type FlowSource = z.infer<typeof FlowSourceSchema>
export type FlowSourceKind = FlowSource['kind']

/** El id de un agente propio del flujo (no del catálogo): `custom-<n>`. Su prompt lo escribe
 *  quien lo agrega, porque no hay plantilla de donde sacarlo. */
export const CUSTOM_AGENT_PREFIX = 'custom-'

/** Dónde vive la config de una organización: un repo, la carpeta de su `runner.yaml` y la rama a
 *  la que se proponen los cambios. */
export const FlowPublishTargetSchema = z.object({
  repo: z.string().regex(/^[\w.-]+\/[\w.-]+$/, 'el repo va como owner/repo'),
  /** La carpeta del `runner.yaml` dentro del repo; vacía, la raíz. */
  path: z.string().regex(/^(?!\/)(?!.*\.\.)[^\\]*$/, 'una carpeta relativa, sin ..'),
  base: z.string().trim().min(1),
})
export type FlowPublishTarget = z.infer<typeof FlowPublishTargetSchema>

/** Lo que manda la web al crear o guardar un flujo. */
export const FlowInputSchema = z.object({
  name: z.string().trim().min(1).max(60),
  paused: z.boolean(),
  /** `owner/repo`. Un repo está en un solo flujo. */
  repos: z.array(z.string().regex(/^[^/\s]+\/[^/\s]+$/)),
  source: FlowSourceSchema,
  template: z.string().min(1),
  /** Dónde corren sus agentes si la tarjeta no dice otro: un provider del catálogo. Lo hereda
   *  cada agente sin `provider` ni `providers` al escribir la config. Un flujo guardado antes
   *  puede no tenerlo. */
  provider: z.string().min(1).optional(),
  /** Las tarjetas, sus agentes y lo que quedó a mano. */
  board: ReadCardsSchema,
  /** Adónde se propuso por última vez como PR. Sin esto, se propone al repo de config del runner. */
  publish_target: FlowPublishTargetSchema.optional(),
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

/** Una tarjeta del agente que corre en cualquier columna (el CI rojo, un review con cambios). */
export const FlowSeedRunSchema = z.object({
  triggers: z.array(CardTriggerSchema).min(1),
  conditions: z.array(CardConditionSchema),
  brief: z.string().optional(),
})
export type FlowSeedRun = z.infer<typeof FlowSeedRunSchema>

export const FlowCatalogAgentSchema = z.object({
  id: z.string(),
  name: z.string(),
  /** Qué hace, en una línea. */
  does: z.string(),
  /** El agente con el que se siembra: prompt, salidas, lo que usa y dónde corre. */
  agent: CardAgentSchema,
  /** La columna que le toca con cada fuente: al cambiar de fuente, la tarjeta se mueve ahí. Para
   *  un Project es un nombre de columna; si el Project no la tiene, va a la primera que corre. Un
   *  board de issues prueba con la de Project y después con la de `issue_status`. */
  default_column: z.object({ issue_status: z.string(), project: z.string() }),
  /** Lo que llega a su columna y algo más, en el mismo lugar. */
  arrive: FlowSeedRunSchema.omit({ triggers: true }),
  /** Sus tarjetas «en cualquier columna». */
  anywhere: z.array(FlowSeedRunSchema),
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

/** Una acción que un agente puede usar. `writes`: cambia algo en GitHub (o afuera) y el agente
 *  sólo la recibe si se le permite escribir. */
export const FlowActionSchema = z.object({ id: z.string(), name: z.string(), writes: z.boolean() })
export type FlowAction = z.infer<typeof FlowActionSchema>

/** Un board de issues (`kind: issues`) que el runner ya lee, con las columnas que declara. */
export const FlowIssueBoardSchema = z.object({
  /** El proyecto de la config del runner. */
  project: z.string(),
  columns: z.array(FlowColumnSchema),
})
export type FlowIssueBoard = z.infer<typeof FlowIssueBoardSchema>

/** Un Project v2 que el runner ya lee, con sus columnas. */
export const FlowProjectSchema = z.object({
  owner: z.string(),
  number: z.number(),
  title: z.string(),
  columns: z.array(FlowColumnSchema),
})
export type FlowProject = z.infer<typeof FlowProjectSchema>

export const EventSignalSchema = z.enum([
  'unblockDependents',
  'notifyParent',
  'notifyParentOfStatus',
  'childPrdOn',
  'notifyParentOfLabels',
  'notifySiblingConflicts',
  'refinedStatuses',
  'notifyBlockersRefined',
  'notifyRelatedMerged',
  'stacking',
]) satisfies z.ZodType<EventSignal>

/** Con qué se arma un flujo: lo fijo (plantillas, agentes, modelos, acciones) y lo de este runner
 *  o esta instalación. */
export const FlowCatalogSchema = z.object({
  templates: z.array(FlowTemplateSchema),
  agents: z.array(FlowCatalogAgentSchema),
  models: z.array(FlowModelSchema),
  actions: z.array(FlowActionSchema),
  /** Los providers donde puede correr un agente (los de `runner.yaml` que el runner registra). El
   *  primero es el default de un flujo nuevo. */
  providers: z.array(z.string()),
  /** Las señales del intake prendidas: los eventos y campos que dependen de otra, en gris. */
  signals: z.array(EventSignalSchema),
  issue_status_columns: z.array(FlowColumnSchema),
  issue_boards: z.array(FlowIssueBoardSchema),
  projects: z.array(FlowProjectSchema),
  /** Los repos que el runner ve (`owner/repo`). */
  repos: z.array(z.string()),
  /** Los proyectos de su config que se pueden importar como flujo (`POST /api/flows/import`) y a
   *  los que se exporta (`GET /api/flows/:id/export`). Sin config (la App), ausente. */
  config_projects: z.array(z.string()).optional(),
  /** A dónde se proponen los cambios por defecto (la config que lee el runner, si viene de git). */
  publish_target: FlowPublishTargetSchema.optional(),
})
export type FlowCatalog = z.infer<typeof FlowCatalogSchema>

export const FlowsResponseSchema = z.object({
  flows: z.array(FlowSchema),
  catalog: FlowCatalogSchema,
})
export type FlowsResponse = z.infer<typeof FlowsResponseSchema>

/** `POST /api/flows/import`: un proyecto de la config del runner, leído como flujo. */
export const FlowImportRequestSchema = z.object({
  /** El id del proyecto en la config (`projects:` de `runner.yaml`). */
  project: z.string().min(1),
  name: z.string().trim().min(1).max(60).optional(),
})
export type FlowImportRequest = z.infer<typeof FlowImportRequestSchema>

/** Un archivo de la config de un proyecto, relativo a su carpeta. */
export const FlowFileSchema = z.object({ path: z.string().min(1), content: z.string() })
export type FlowFile = z.infer<typeof FlowFileSchema>

/** `GET /api/flows/:id/export`: los `agents/` y `pipelines/` del proyecto que escribe el flujo. Lo
 *  compilado de sus tarjetas, y lo que quedó a mano tal cual está (byte a byte). `project.yaml` y
 *  `runner.yaml` no se tocan. */
export const FlowExportSchema = z.object({
  /** El proyecto de la config que lee la fuente del flujo, si hay uno. */
  project: z.string().optional(),
  files: z.array(FlowFileSchema),
})
export type FlowExport = z.infer<typeof FlowExportSchema>

/** Un archivo que cambia en el repo de config: lo que hay en la rama base y lo que queda. */
export const FlowChangeSchema = z.object({
  /** Ruta en el repo. */
  path: z.string().min(1),
  status: z.enum(['added', 'modified', 'removed']),
  before: z.string().optional(),
  after: z.string().optional(),
})
export type FlowChange = z.infer<typeof FlowChangeSchema>

/** `POST /api/flows/:id/publish/preview {target}`: qué cambiaría el flujo guardado en la rama base.
 *  `base_sha` es el commit contra el que se comparó: publicar exige que la rama siga ahí. */
export const FlowPublishPreviewSchema = z.object({
  target: FlowPublishTargetSchema,
  project: z.string(),
  base_sha: z.string(),
  changes: z.array(FlowChangeSchema),
})
export type FlowPublishPreview = z.infer<typeof FlowPublishPreviewSchema>

export const FlowPublishPreviewRequestSchema = z.object({ target: FlowPublishTargetSchema })

/** `POST /api/flows/:id/publish`: abre la PR con lo que se vio en el preview, en una rama nueva. */
export const FlowPublishRequestSchema = z.object({
  target: FlowPublishTargetSchema,
  base_sha: z.string().min(1),
})
export type FlowPublishRequest = z.infer<typeof FlowPublishRequestSchema>

export const FlowPublishResultSchema = z.object({
  url: z.string(),
  number: z.number(),
  branch: z.string(),
  /** El flujo con el destino guardado: la próxima PR sale al mismo lugar. */
  flow: FlowSchema,
})
export type FlowPublishResult = z.infer<typeof FlowPublishResultSchema>

/**
 * La GitHub App: quien la instala entra con su login de GitHub y configura los flujos de cada
 * instalación (una organización o una cuenta) desde la página de config, sin token del runner.
 */

/** `GET /api/app/info`: lo público de la App de este runner. La web lo pide al runner que eligió
 *  para armar el login con SU App (otro runner, otra App). */
export const AppInfoSchema = z.object({
  client_id: z.string(),
})
export type AppInfo = z.infer<typeof AppInfoSchema>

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
