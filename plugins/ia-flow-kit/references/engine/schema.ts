/**
 * El modelo de definiciones: la forma de una fuente, un agente y una pipeline, venga de donde
 * venga (YAML, SQLite, …). Cada datasource produce estos documentos; `SourceBuilder` los arma.
 * Los pasos son nodos abiertos (`StepNode`): cada tipo de paso los valida con su propia factory.
 */
import { type ConditionRow as ConditionRowType, refsOf } from '@ia-flow/agent-engine'
import { z } from 'zod'

const CONDITION_OPS = [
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

const Logic = z.enum(['and', 'or']).optional()

/** El id de una condición con nombre (`owned_task`, `not-echo`). */
const ConditionId = z
  .string()
  .regex(/^[a-z][a-z0-9_-]*$/, 'minúsculas, dígitos, _ y -; empieza con una letra')

const ConditionLeaf = z.strictObject({
  field: z.string().min(1),
  op: z.enum(CONDITION_OPS),
  value: z.unknown().optional(),
  /** Otro campo del mismo payload contra el que comparar, en vez de `value`. */
  valueFrom: z.string().min(1).optional(),
  logic: Logic,
})

/** Una fila: una condición, un grupo, su negación o una condición con nombre. `all` es una lista
 *  entre paréntesis (sus filas se pliegan con su `logic`); `any` se cumple con alguna, y sus filas
 *  no llevan `logic`; `not` niega una fila (sin `logic` propio); `ref` es una de `conditions:`. */
const ConditionRow: z.ZodType<ConditionRowType> = z.lazy(() =>
  z.union([
    ConditionLeaf,
    z.strictObject({ all: z.array(ConditionRow).min(1), logic: Logic }),
    z.strictObject({ any: z.array(AnyMember).min(1), logic: Logic }),
    z.strictObject({ not: AnyMember, logic: Logic }),
    z.strictObject({ ref: ConditionId, logic: Logic }),
  ]),
)

/** Una fila sin `logic`: la de un `any` o un `not`. */
const AnyMember: z.ZodType<ConditionRowType> = z.lazy(() =>
  z.union([
    ConditionLeaf.omit({ logic: true }),
    z.strictObject({ all: z.array(ConditionRow).min(1) }),
    z.strictObject({ any: z.array(AnyMember).min(1) }),
    z.strictObject({ not: AnyMember }),
    z.strictObject({ ref: ConditionId }),
  ]),
)

export const ConditionRows = z.array(ConditionRow)

/** Filas donde todavía no se resuelven condiciones con nombre (fuera de una fuente: el `when` de un
 *  proyecto, sus `taskActions`): un `ref` ahí rompe la carga en vez de fallar al evaluarse. */
export const ConditionRowsWithoutRefs = ConditionRows.refine(
  (rows) => refsOf(rows).length === 0,
  // `abort`: un refine que se encadene después (y lea las hojas) no ve un `ref`.
  {
    message: 'acá no se resuelven condiciones con nombre: escribí las filas (sin ref)',
    abort: true,
  },
)

/** Lo que una condición con nombre suma a su nodo: qué es y sobre qué eventos vale. */
const NamedMeta = {
  description: z.string().optional(),
  /** Los eventos sobre los que vale: usarla en un `when` que escucha otro rompe la carga. */
  on: z.array(z.string().min(1)).min(1).optional(),
}

/** Las formas de una condición con nombre: un nodo del árbol (sin `logic`: lo pone quien la usa)
 *  más `NamedMeta`. */
const NAMED_CONDITION_SHAPES = [
  ConditionLeaf.omit({ logic: true }).extend(NamedMeta),
  z.strictObject({ all: z.array(ConditionRow).min(1), ...NamedMeta }),
  z.strictObject({ any: z.array(AnyMember).min(1), ...NamedMeta }),
  z.strictObject({ not: AnyMember, ...NamedMeta }),
  z.strictObject({ ref: ConditionId, ...NamedMeta }),
] as const

/** Una condición con nombre. */
const NamedConditionNode = z.union(NAMED_CONDITION_SHAPES)

/** Las condiciones con nombre por id: se usan con `{ ref: <id> }` en cualquier `when`. */
export const ConditionsNode = z.record(ConditionId, NamedConditionNode)
export type ConditionsNode = z.infer<typeof ConditionsNode>

/** Un archivo de condiciones (`conditions/*.yaml`). */
export const ConditionsDoc = z.strictObject({ conditions: ConditionsNode })
export type ConditionsDoc = z.infer<typeof ConditionsDoc>

const [leaf, all, any, not, ref] = NAMED_CONDITION_SHAPES
const withId = { id: ConditionId }

/** UNA condición con nombre como documento propio, con su `id` (un datasource que guarda un bloque
 *  por fila, como `SqliteDefinitionSource`): `{ id, field, op, value, description? }`. */
export const ConditionDoc = z.union([
  leaf.extend(withId),
  all.extend(withId),
  any.extend(withId),
  not.extend(withId),
  ref.extend(withId),
])
export type ConditionDoc = z.infer<typeof ConditionDoc>

export const StepNode = z.record(z.string(), z.unknown())

const EventFieldType = z.enum(['string', 'number', 'boolean', 'list', 'object'])

/**
 * Un evento que la fuente declara (`events/`): su tipo y los campos de su payload, por ruta
 * punteada. Con él, un `when` sobre ese evento se valida al cargar como los del catálogo de la app
 * (`Catalogs.events`). `extends` suma los campos de otro evento ya conocido.
 */
export const EventDoc = z.strictObject({
  id: z.string().min(1),
  description: z.string().optional(),
  extends: z.string().min(1).optional(),
  /** El payload trae lo que sea (un webhook crudo): cualquier campo pasa. */
  open: z.boolean().optional(),
  fields: z
    .record(
      z.string().min(1),
      z.union([
        EventFieldType,
        z.strictObject({
          type: EventFieldType,
          description: z.string().optional(),
          values: z.array(z.string()).optional(),
          optional: z.boolean().optional(),
        }),
      ]),
    )
    .optional(),
})
export type EventDoc = z.infer<typeof EventDoc>

/**
 * El gate semántico (`whenText`): el criterio en lenguaje natural, o `{ text, systemPrompts,
 * fields }` (`fields`: el clasificador ve sólo esos campos del evento, no el evento entero).
 * El modelo que decide es el del agente que cumple la capacidad `whenText` (ver el engine).
 * Un system prompt se nombra por id —uno del `source.yaml` o del catálogo— o va inline
 * (`{ text }`); se resuelven al cargar.
 */
export const WhenTextNode = z.union([
  z.string().min(1),
  z.strictObject({
    text: z.string().min(1),
    systemPrompts: z
      .array(z.union([z.string().min(1), z.strictObject({ text: z.string().min(1) })]))
      .optional(),
    /** Sólo estos campos del evento van al clasificador (rutas punteadas, como un `when`). */
    fields: z.array(z.string().min(1)).min(1).optional(),
  }),
])
export type WhenTextNode = z.infer<typeof WhenTextNode>
export type StepNode = z.infer<typeof StepNode>

/** `end`, un paso o una lista de pasos. */
export const RouteToNode = z.union([
  z.literal('end'),
  StepNode,
  z.array(z.union([z.literal('end'), StepNode])),
])

export const ExitRouteNode = z.strictObject({
  when: z.string().optional(),
  to: RouteToNode.optional(),
  report: StepNode.nullable().optional(),
})

export const ErrorRouteNode = z.strictObject({
  to: RouteToNode.optional(),
  /** Nombre de un mapper del catálogo: el input de cada destino a partir del error. */
  input: z.string().optional(),
  /** Nombre de un mapper del catálogo: el input del reporte a partir del error. */
  report: z.string().optional(),
})

/** Qué corre si interrumpen al agente (`ifRunning: interrupt` de la regla que viene): sus pasos
 *  leen `{{steps.interruption.reason}}` / `{{steps.interruption.progress}}`. */
export const InterruptRouteNode = z.strictObject({
  to: RouteToNode.optional(),
})

/** `30s`, `45m`, `2h`. */
export const Duration = z.string().regex(/^\d+(s|m|h)$/, 'una duración: `30s`, `45m`, `2h`')

const DURATION_MS = { s: 1_000, m: 60_000, h: 3_600_000 } as const

export function durationMs(duration: string): number {
  const unit = duration.at(-1) as keyof typeof DURATION_MS
  return Number(duration.slice(0, -1)) * DURATION_MS[unit]
}

const SystemPromptRefs = z.array(
  z.strictObject({ id: z.string().optional(), text: z.string().optional() }),
)

const Defaults = {
  onError: ErrorRouteNode.nullable().optional(),
  onInterrupt: InterruptRouteNode.nullable().optional(),
  report: StepNode.nullable().optional(),
}

const IfQueuedMode = z.enum(['replace', 'keep', 'merge'])

const EventFilterNode = z.strictObject({
  on: z.array(z.string().min(1)).min(1),
  when: ConditionRows.optional(),
})

/** Un filtro de `interruptOn`: el de siempre, con su propio motivo opcional. */
const InterruptOnNode = z.strictObject({
  on: z.array(z.string().min(1)).min(1),
  when: ConditionRows.optional(),
  /** Qué pasó, en palabras, cuando este filtro interrumpe (plantilla contra el payload). */
  reason: z.string().min(1).optional(),
})

const ActionEntry = z.union([
  z.string(),
  z.strictObject({
    action: z.string(),
    allowWrite: z.boolean().optional(),
    /** Campos del input que fija la config (`Action.bind`). */
    with: z.record(z.string(), z.unknown()).optional(),
    /** Para una acción que el catálogo arma a pedido (`ActionProvider`): cómo armarla. */
    options: z.record(z.string(), z.unknown()).optional(),
  }),
])

const InputField = z.strictObject({
  type: z.enum(['string', 'number', 'boolean']),
  description: z.string().optional(),
  optional: z.boolean().optional(),
})

/** Un schema de input: uno del catálogo por nombre, o los campos inline. */
const InputRef = z.union([z.string(), z.record(z.string(), InputField)])

/**
 * Una salida del agente, en la forma del core v3: `description` es lo que el modelo lee para
 * elegirla (el `when` de `routes`), `input` lo que entrega además del input de los destinos (va
 * en el payload del evento `agent.<id>.<salida>`), `default` lo que corre si la pipeline no la
 * reclama (el `to` de `routes`: pasos, o `end`), y `report` el reporte de cierre sólo para ella.
 */
export const ExitNode = z.strictObject({
  description: z.string().optional(),
  input: InputRef.optional(),
  default: RouteToNode.optional(),
  report: StepNode.nullable().optional(),
  /** Sólo se ofrece si un paso la nombra en su `exits`: una salida para una situación puntual. */
  optional: z.boolean().optional(),
})
export type ExitNode = z.infer<typeof ExitNode>

/**
 * Una salida en el `exits` de un paso de agente: la ofrece en ese paso, y puede cambiarle el texto
 * (`description`) o el reporte (`report`, `null` sin reporte). El destino va en `outcomes`.
 */
export const StepExitNode = z.strictObject({
  description: z.string().optional(),
  report: StepNode.nullable().optional(),
})
export type StepExitNode = z.infer<typeof StepExitNode>

/**
 * Un subagente de un agente (`agents.<nombre>` de su YAML): otro agente de la fuente (`ref`) que el
 * agente puede llamar como una tool con ese nombre, ajustado como un paso (`brief`,
 * `withoutActions`, `exits`). Qué puede hacer y dónde corre lo decide la app (`Catalogs.subagents`).
 */
export const SubagentNode = z.strictObject({
  /** El agente en el que se delega: `<agente>` de la fuente (`agents/*.yaml`), o
   *  `<fuente>/<agente>` de otra fuente de la app (`Catalogs.sources`). */
  ref: z.string().min(1).optional(),
  /** `claude`: los `.claude/agents/*.md` del repo (todavía no: fase 2). */
  from: z.literal('claude').optional(),
  /** Para qué sirve: lo lee el modelo para decidir cuándo llamarlo. */
  description: z.string().min(10),
  /** Se antepone a su prompt: qué se le pide en este rol. */
  brief: z.string().optional(),
  /** Ids de actions del agente que lo llama que el subagente no hereda. */
  withoutActions: z.array(z.string().min(1)).min(1).optional(),
  /** Las salidas que ofrece como subagente (como las de un paso). */
  exits: z.record(z.string(), StepExitNode).optional(),
  /**
   * MCP del agente que lo llama que el subagente no hereda: `<id>: false`. Sólo quita; la variante
   * de lectura la dice el catálogo, no el agente.
   */
  mcp: z.record(z.string().min(1), z.literal(false)).optional(),
  /** Cuántas llamadas suyas a la vez desde una misma ejecución. */
  maxConcurrent: z.number().int().positive().max(8).optional(),
  /** Cuánto puede tardar: pasado, se corta. */
  timeoutMinutes: z.number().int().positive().max(120).optional(),
  /** El tope de vueltas de su modelo: su costo. */
  maxToolRounds: z.number().int().positive().max(200).optional(),
})
export type SubagentNode = z.infer<typeof SubagentNode>

/** El nombre de un subagente: el de su tool. */
export const SubagentName = z
  .string()
  .regex(
    /^[a-z][a-z0-9_]{2,40}$/,
    'el nombre de un subagente es el de su tool: minúsculas, números y _',
  )

export const AgentDoc = z.strictObject({
  id: z.string().min(1),
  /** Un provider con su `providerConfig` — o `providers`, varios candidatos en orden. */
  provider: z.string().min(1).optional(),
  /** Candidatos en orden de preferencia: cada uno con su config y, si hace falta, su
   *  `when`/`whenText`. Corre en el primero elegible con lugar. */
  providers: z
    .array(
      z.strictObject({
        id: z.string().min(1),
        config: z.record(z.string(), z.unknown()).optional(),
        when: ConditionRows.optional(),
        whenText: WhenTextNode.optional(),
      }),
    )
    .min(1)
    .optional(),
  prompt: z.string(),
  /** Lo que recibe cuando lo alcanza una ruta (`{{input.x}}`): un schema del catálogo por nombre,
   *  o los campos inline. */
  input: InputRef.optional(),
  systemPrompts: SystemPromptRefs.optional(),
  variables: z
    .record(
      z.string(),
      z.union([
        z.string(),
        z.strictObject({
          value: z.string(),
          full: z.string().optional(),
          description: z.string().optional(),
        }),
      ]),
    )
    .optional(),
  tools: z.array(z.string()).optional(),
  actions: z.array(ActionEntry).optional(),
  /** Todas sus acciones pueden escribir: listarlas ya es la decisión del operador. Sin esto, una
   *  que escribe necesita `allowWrite: true` en su entrada. */
  allowWrites: z.boolean().optional(),
  onStart: z.array(StepNode).optional(),
  injects: z.array(EventFilterNode).optional(),
  /** Qué eventos puede esperar a mitad de su turno (`wait_for_event`): la ejecución se pausa y
   *  sigue en la misma conversación cuando llega uno, o vence el plazo. */
  waits: z
    .strictObject({
      on: z.array(z.string().min(1)).min(1),
      defaultMinutes: z.number().int().positive().optional(),
      maxMinutes: z.number().int().positive().optional(),
    })
    .optional(),
  /** Retomar su conversación entre ejecuciones: el próximo evento de la misma conversación de
   *  origen (`by: slack.thread`, el hilo de Slack) sigue el historial guardado. Ver
   *  `AgentConversationPolicy` en el core. */
  conversation: z
    .strictObject({
      by: z.literal('slack.thread'),
      /** Días sin actividad tras los que vence. Default: 7. */
      ttlDays: z.number().int().positive().max(90).optional(),
      /** Tope de lo guardado, en tokens estimados: se cortan los turnos más viejos. Default: 40000. */
      maxTokens: z.number().int().min(1_000).max(200_000).optional(),
      /** Tope de cada resultado de tool guardado (caracteres). Default: 2000. */
      maxToolResultChars: z.number().int().min(100).max(50_000).optional(),
    })
    .optional(),
  /** Cuántas corridas de este agente a la vez, entre todas las tasks. */
  maxConcurrent: z.number().int().positive().optional(),
  providerConfig: z.record(z.string(), z.unknown()).optional(),
  /** Por id (del catálogo `mcpServers`) o inline. Un id que el catálogo no tiene se omite con un
   *  aviso: el agente corre sin ese servidor. */
  mcpServers: z
    .array(
      z.union([
        z.string(),
        z.strictObject({ id: z.string(), config: z.record(z.string(), z.unknown()) }),
      ]),
    )
    .optional(),
  continueOnError: z.boolean().optional(),
  when: ConditionRows.optional(),
  /** Donde sea que corra: un modelo decide si el evento le corresponde (ver `WhenTextNode`). */
  whenText: WhenTextNode.optional(),
  /** Sus salidas (core v3): ver `ExitNode`. */
  exits: z.record(z.string(), ExitNode).optional(),
  /** Los agentes de la fuente que puede llamar como tools: ver `SubagentNode`. */
  agents: z.record(SubagentName, SubagentNode).optional(),
  /** La forma vieja de `exits` (`when`/`to`): se acepta con un aviso. No con las dos. */
  routes: z.record(z.string(), ExitRouteNode).optional(),
  ...Defaults,
})
export type AgentDoc = z.infer<typeof AgentDoc>

/**
 * El tope de corridas por task (`MaxRuns` del core). `counts`/`resetOn` son filtros de evento,
 * como `interruptOn`; `onExhausted`, los pasos (acciones) que corren en vez de la pipeline.
 */
const MaxRunsNode = z.strictObject({
  max: z.number().int().min(1),
  /** Default: el id de la pipeline. Dos pipelines con el mismo nombre comparten la cuenta. */
  counter: z.string().min(1).optional(),
  counts: z.array(EventFilterNode).optional(),
  resetOn: z.array(EventFilterNode).optional(),
  /** Una cuenta cuya última corrida es más vieja que esto arranca de cero (`24h`). */
  window: Duration.optional(),
  /** Sin pasos, lo atiende un flujo sobre `pipeline.<id>.exhausted`. */
  onExhausted: z.array(StepNode).optional(),
})

/**
 * Cómo convive una pipeline con las demás corridas de su task: lo que hoy va suelto en cada
 * pipeline. Con nombre (`policies` de la fuente) se escribe una vez y las pipelines la nombran en
 * `policy`; lo que una pipeline declara suelto pisa lo de su política, campo por campo.
 */
export const PolicyShape = {
  /** Si matchea, impide que corran las pipelines de menor prioridad para este evento. */
  exclusive: z.boolean().optional(),
  ifRunning: z.enum(['wait', 'skip', 'interrupt']).optional(),
  /** Con `ifRunning: interrupt`: qué eventos interrumpen; los demás esperan. */
  interruptOn: z.array(InterruptOnNode).optional(),
  /** Qué pasó, en palabras, cuando esta pipeline interrumpe (plantilla contra el payload; gana
   *  sobre `engine.interrupt.reason`, y el `reason` de un `interruptOn` gana sobre éste). */
  interruptReason: z.string().min(1).optional(),
  ifPaused: z.enum(['supersede', 'wait']).optional(),
  /** Una pipeline sin agentes que no corre si el evento ya lo recibió la ejecución de su task
   *  (`skip`): ver `Pipeline.ifInjected`. */
  ifInjected: z.enum(['run', 'skip']).optional(),
  /** Un modo, o una lista `{ on, when?, mode }`: el primer filtro que pasa da el modo, y cada
   *  regla es un carril de cola propio (ver `Pipeline.ifQueued`). */
  ifQueued: z
    .union([IfQueuedMode, z.array(EventFilterNode.extend({ mode: IfQueuedMode })).min(1)])
    .optional(),
  /** Las pipelines cuyo trabajo hace también ésta en la task (por id), o un filtro `{ on, when }`
   *  sobre el evento de la otra corrida: ver `Pipeline.supersedes`. */
  supersedes: z
    .array(z.union([z.string().min(1), EventFilterNode]))
    .min(1)
    .optional(),
  /** Tope de corridas por task: pasado `max`, corre `onExhausted` en vez de la pipeline. Una
   *  lista son varios topes (uno por razón), cada uno con su `counter` y su `counts`. */
  maxRuns: z.union([MaxRunsNode, z.array(MaxRunsNode).min(1)]).optional(),
}

export const PolicyNode = z.strictObject({
  /** Para leerla: no cambia nada. */
  description: z.string().optional(),
  ...PolicyShape,
})
export type PolicyNode = z.infer<typeof PolicyNode>

/** Un archivo de políticas con nombre, además de las de `source` (como `ConditionsDoc`). */
export const PoliciesDoc = z.strictObject({ policies: z.record(z.string().min(1), PolicyNode) })
export type PoliciesDoc = z.infer<typeof PoliciesDoc>

/** UNA política con nombre como documento propio, con su `id` (ver `ConditionDoc`). */
export const PolicyDoc = PolicyNode.extend({ id: z.string().min(1) })
export type PolicyDoc = z.infer<typeof PolicyDoc>

export const SourceDoc = z.strictObject({
  /** Su id, si el datasource lo lee de la definición (ver `SourceDocs.id`). */
  id: z.string().min(1).optional(),
  /** Constantes de la fuente, si el datasource las sustituye al leer (`{{vars.x}}` en YAML). */
  vars: z.record(z.string(), z.unknown()).optional(),
  /** Van ANTES de los de cada agente de la fuente: el prefijo compartido (y cacheable) de todos. */
  systemPrompts: SystemPromptRefs.optional(),
  /** Quién cumple cada capacidad del engine (`whenText`, `fileFocus`, …): un paso, típicamente
   *  `{ agent: <id> }` con un modelo chico. Ver `Capability` en el engine. */
  capabilities: z.record(z.string().min(1), StepNode).optional(),
  /** Las políticas con nombre que sus pipelines referencian en `policy` (ver `PolicyNode`). */
  policies: z.record(z.string().min(1), PolicyNode).optional(),
  /** Condiciones con nombre de la fuente, además de las de sus archivos de condiciones. */
  conditions: ConditionsNode.optional(),
  ...Defaults,
})
export type SourceDoc = z.infer<typeof SourceDoc>

export const PipelineDoc = z.strictObject({
  id: z.string().min(1),
  /** Para leerla: no cambia nada. */
  name: z.string().optional(),
  on: z.array(z.string().min(1)).min(1),
  scope: z.record(z.string(), z.unknown()).optional(),
  enabled: z.boolean().optional(),
  position: z.number().optional(),
  /** Los pasos son alternativas: corre sólo el primero cuyo `when` pasa (ver `Pipeline`). */
  firstMatch: z.boolean().optional(),
  /** Cómo convive con las demás corridas de la task: una política de la fuente por id, o inline.
   *  Lo que la pipeline declara suelto (`ifRunning`, `maxRuns`, …) pisa lo de la política. */
  policy: z.union([z.string().min(1), PolicyNode]).optional(),
  ...PolicyShape,
  when: ConditionRows.optional(),
  /** Después del `when`: un modelo decide si la pipeline corre (ver `WhenTextNode`). */
  whenText: WhenTextNode.optional(),
  /** Lo que cada `emit` del `do` (y de sus destinos) lleva si no lo dice: `inherit`, `detach` y
   *  `guard: true` (éste, sólo en los pasos con `when`). Un paso lo pisa con su propio valor. */
  emitDefaults: z
    .strictObject({
      inherit: z.boolean().optional(),
      detach: z.boolean().optional(),
      guard: z.literal(true).optional(),
    })
    .optional(),
  /** Sus pasos. Vacío (o ausente) sólo con `ifRunning: interrupt`: una reacción que sólo corta al
   *  agente que corre (una persona puso `blocked`), sin nada que hacer después. */
  do: z.array(StepNode).default([]),
  /** Overrides por agente: `routes.<agentId>.routes.<salida>` (`null` la elimina). */
  routes: z
    .record(
      z.string(),
      z.strictObject({
        routes: z.record(z.string(), ExitRouteNode.nullable()).optional(),
        ...Defaults,
      }),
    )
    .optional(),
  /** A dónde lleva cada salida en esta pipeline, por nombre: `<agente>.<salida>`, o `<salida>` a
   *  secas si un solo paso del `do` la declara. Pasos (uno o una lista) o `end`. Es azúcar de
   *  `routes.<agente>.routes.<salida>.to`: corre igual, y la misma salida en los dos no carga. */
  outcomes: z.record(z.string().min(1), RouteToNode).optional(),
  ...Defaults,
})
export type PipelineDoc = z.infer<typeof PipelineDoc>

/** Claves que cualquier paso puede llevar además de las suyas. */
export const CommonStepShape = {
  id: z.string().min(1).optional(),
  when: ConditionRows.optional(),
  whenText: WhenTextNode.optional(),
  continueOnError: z.boolean().optional(),
}
