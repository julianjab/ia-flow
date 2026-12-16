/**
 * Los bloques de la fuente de un ámbito (la App de configuración, T180 B4): leerlos, guardarlos
 * con `if_rev`, validarlos sin guardar y exportarlos.
 * `…/api/app/installations/:i/scopes/:kind/:id/{blocks,<kind>/:blockId,validate,export}` del runner.
 *
 * El sobre del wire va en snake_case; los documentos de cada bloque van con las claves del YAML del
 * engine tal cual (`firstMatch`, `onError`…). Los bloques son la forma LAXA de esos documentos:
 * lo que la web necesita leer, con lo complejo (pasos, condiciones) como `unknown`. La validación
 * estricta la hace el runner con los schemas de `@ia-flow/agent-engine-definitions`.
 *
 * Regla de paridad (la verifica `apps/runner-v2/src/app/blocksParity.test.ts`): un documento que
 * el schema estricto acepta, el bloque de acá también. Un bloque puede ser más laxo, nunca más
 * estricto.
 */
import { z } from 'zod'

/** Las clases de bloque: las listas de la fuente (agentes, flujos, eventos, condiciones,
 *  políticas y pasos con nombre) y su documento (`source`). */
export const BlockKindSchema = z.enum([
  'agents',
  'flows',
  'events',
  'conditions',
  'policies',
  'steps',
  'source',
])

const Doc = z.record(z.string(), z.unknown())

/** Un agente (`AgentDoc`): su prompt y sus salidas; el resto, tal cual. */
export const AgentBlockSchema = z
  .object({
    id: z.string().min(1),
    prompt: z.string(),
    provider: z.string().optional(),
    exits: z.record(z.string(), Doc).optional(),
  })
  .passthrough()

/** Un flujo (`PipelineDoc`): sus eventos, sus pasos y a dónde lleva cada salida. */
export const FlowBlockSchema = z
  .object({
    id: z.string().min(1),
    name: z.string().optional(),
    on: z.array(z.string()),
    do: z.array(Doc),
    outcomes: z.record(z.string(), z.unknown()).optional(),
  })
  .passthrough()

/** Un evento propio de la fuente (`EventDoc`). */
export const EventBlockSchema = z
  .object({
    id: z.string().min(1),
    description: z.string().optional(),
    extends: z.string().optional(),
    open: z.boolean().optional(),
    fields: z.record(z.string(), z.unknown()).optional(),
  })
  .passthrough()

/** Una condición con nombre (`ConditionDoc`): un nodo del árbol (`field`/`op`/`value`, `all`,
 *  `any`, `not` o `ref`) con su `id`; los `when` la usan con `{ ref: <id> }`. */
export const ConditionBlockSchema = z
  .object({
    id: z.string().min(1),
    description: z.string().optional(),
    on: z.array(z.string()).optional(),
  })
  .passthrough()

/** Una política con nombre (`PolicyDoc`): cómo convive una pipeline con las demás corridas de su
 *  task; los flujos la nombran en `policy`. */
export const PolicyBlockSchema = z
  .object({
    id: z.string().min(1),
    description: z.string().optional(),
    ifRunning: z.string().optional(),
    maxRuns: z.record(z.string(), z.unknown()).optional(),
  })
  .passthrough()

/** Unos pasos guardados con nombre (`StepsDoc`): la App los inserta como copia en un flujo; el
 *  engine no los lee. */
export const StepsBlockSchema = z
  .object({
    id: z.string().min(1),
    name: z.string().optional(),
    description: z.string().optional(),
    steps: z.array(Doc).min(1),
  })
  .passthrough()

/** El documento de la fuente (`SourceDoc`): sus `vars` y los defaults (`onError`, `onInterrupt`). */
export const SourceBlockSchema = z
  .object({ vars: z.record(z.string(), z.unknown()).optional() })
  .passthrough()

/** El id del documento de la fuente: es uno solo. */
export const SOURCE_BLOCK_ID = 'source'

export const BlockRefSchema = z.object({ kind: BlockKindSchema, id: z.string().min(1) })

/** Un problema de la fuente, ubicado: el bloque y la ruta del campo dentro de él (`''` si es
 *  del documento entero). */
export const BlockProblemSchema = z.object({
  ref: BlockRefSchema,
  path: z.string(),
  message: z.string(),
  severity: z.enum(['error', 'warning']),
})

/** `GET …/blocks`: el índice de la fuente, su `rev` y los problemas de la fuente entera. */
export const BlockSummarySchema = z.object({
  source_id: z.string(),
  rev: z.number().int().nonnegative(),
  blocks: z.array(BlockRefSchema.extend({ name: z.string().optional() })),
  problems: z.array(BlockProblemSchema),
})

/** Una salida de un agente y el flujo implícito que el engine arma con ella: el evento que publica
 *  y quién la reclama (`outcomes`/`routes` de un flujo, o un flujo con ese evento en su `on`). */
export const ImplicitFlowSchema = z.object({
  exit: z.string(),
  event: z.string(),
  /** La salida trae su `default` (corre si nadie la reclama). */
  has_default: z.boolean(),
  claimed_by: z.array(z.string()),
})

/** `GET …/<kind>/:blockId`: el documento y el `rev` de la fuente. `?expand=1` en un agente suma
 *  `implicit_flows`. */
export const BlockReadSchema = z.object({
  kind: BlockKindSchema,
  id: z.string().min(1),
  rev: z.number().int().nonnegative(),
  doc: Doc,
  implicit_flows: z.array(ImplicitFlowSchema).optional(),
})

/** `PUT …/<kind>/:blockId`: el documento entero y el `rev` que se leyó. */
export const SaveBlockRequestSchema = z.object({
  doc: Doc,
  if_rev: z.number().int().nonnegative(),
})

/** Lo que devuelve un `PUT` o un `DELETE` que se guardó: el `rev` nuevo y los avisos. */
export const SaveBlockResultSchema = z.object({
  rev: z.number().int().nonnegative(),
  problems: z.array(BlockProblemSchema),
})

/** El cuerpo de un `422`: el documento o la fuente con el cambio no pasan. */
export const BlockRejectionSchema = z.object({
  error: z.string(),
  problems: z.array(BlockProblemSchema),
})

export const BlockChangeSchema = z.discriminatedUnion('op', [
  z.object({ op: z.literal('put'), kind: BlockKindSchema, id: z.string().min(1), doc: Doc }),
  z.object({ op: z.literal('delete'), kind: BlockKindSchema, id: z.string().min(1) }),
])

/** `POST …/validate`: un borrador (uno o varios cambios) contra la fuente guardada, sin guardar. */
export const ValidateRequestSchema = z.object({ changes: z.array(BlockChangeSchema) })

/** `waiting_runs`: las ejecuciones pausadas en flujos de esta fuente; una que cambió de forma no
 *  podrá seguir donde quedó. */
export const ValidateResultSchema = z.object({
  ok: z.boolean(),
  problems: z.array(BlockProblemSchema),
  waiting_runs: z.number().int().nonnegative(),
})

/** `GET …/export`: la fuente en YAML con el layout de un proyecto (`source.yaml`,
 *  `agents/<id>.yaml`, `pipelines/<id>.yaml`, `events/<id>.yaml`, `conditions/<id>.yaml`,
 *  `steps/<id>.yaml`; las políticas con nombre van en `source.yaml`, que el YAML lee). */
export const BlockExportSchema = z.object({ files: z.record(z.string(), z.string()) })

export type BlockKind = z.infer<typeof BlockKindSchema>
export type AgentBlock = z.infer<typeof AgentBlockSchema>
export type FlowBlock = z.infer<typeof FlowBlockSchema>
export type EventBlock = z.infer<typeof EventBlockSchema>
export type ConditionBlock = z.infer<typeof ConditionBlockSchema>
export type PolicyBlock = z.infer<typeof PolicyBlockSchema>
export type StepsBlock = z.infer<typeof StepsBlockSchema>
export type SourceBlock = z.infer<typeof SourceBlockSchema>
export type BlockRef = z.infer<typeof BlockRefSchema>
export type BlockProblem = z.infer<typeof BlockProblemSchema>
export type BlockSummary = z.infer<typeof BlockSummarySchema>
export type ImplicitFlow = z.infer<typeof ImplicitFlowSchema>
export type BlockRead = z.infer<typeof BlockReadSchema>
export type SaveBlockRequest = z.infer<typeof SaveBlockRequestSchema>
export type SaveBlockResult = z.infer<typeof SaveBlockResultSchema>
export type BlockRejection = z.infer<typeof BlockRejectionSchema>
export type BlockChange = z.infer<typeof BlockChangeSchema>
export type ValidateRequest = z.infer<typeof ValidateRequestSchema>
export type ValidateResult = z.infer<typeof ValidateResultSchema>
export type BlockExport = z.infer<typeof BlockExportSchema>
