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

/** Una condición con nombre: un nodo del árbol (sin `logic`: lo pone quien la usa) más `NamedMeta`. */
const NamedConditionNode = z.union([
  ConditionLeaf.omit({ logic: true }).extend(NamedMeta),
  z.strictObject({ all: z.array(ConditionRow).min(1), ...NamedMeta }),
  z.strictObject({ any: z.array(AnyMember).min(1), ...NamedMeta }),
  z.strictObject({ not: AnyMember, ...NamedMeta }),
  z.strictObject({ ref: ConditionId, ...NamedMeta }),
])

/** Las condiciones con nombre por id: se usan con `{ ref: <id> }` en cualquier `when`. */
export const ConditionsNode = z.record(ConditionId, NamedConditionNode)
export type ConditionsNode = z.infer<typeof ConditionsNode>

/** Un archivo de condiciones (`conditions/*.yaml`). */
export const ConditionsDoc = z.strictObject({ conditions: ConditionsNode })
export type ConditionsDoc = z.infer<typeof ConditionsDoc>

export const StepNode = z.record(z.string(), z.unknown())

/**
 * El gate semántico (`whenText`): el criterio en lenguaje natural, o `{ text, systemPrompts }`.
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
  /** Condiciones con nombre de la fuente, además de las de sus archivos de condiciones. */
  conditions: ConditionsNode.optional(),
  ...Defaults,
})
export type SourceDoc = z.infer<typeof SourceDoc>

const EventFilterNode = z.strictObject({
  on: z.array(z.string().min(1)).min(1),
  when: ConditionRows.optional(),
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
  input: z.union([z.string(), z.record(z.string(), InputField)]).optional(),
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
  routes: z.record(z.string(), ExitRouteNode).optional(),
  ...Defaults,
})
export type AgentDoc = z.infer<typeof AgentDoc>

/**
 * El tope de corridas por task (`MaxRuns` del core). `counts`/`resetOn` son filtros de evento,
 * como `interruptOn`; `onExhausted`, los pasos (acciones) que corren en vez de la pipeline.
 */
/** Los topes de la cadena de eventos de una pipeline: reemplazan a los de la org (`OriginLimits`
 *  del engine). Sin una clave, manda la de la org; sin ninguna de las dos, sin tope. */
export const LimitsNode = z.strictObject({
  maxDepth: z.number().int().nonnegative().optional(),
  maxCostPerOrigin: z.number().nonnegative().optional(),
})
export type LimitsNode = z.infer<typeof LimitsNode>

const MaxRunsNode = z.strictObject({
  max: z.number().int().min(1),
  /** Default: el id de la pipeline. Dos pipelines con el mismo nombre comparten la cuenta. */
  counter: z.string().min(1).optional(),
  counts: z.array(EventFilterNode).optional(),
  resetOn: z.array(EventFilterNode).optional(),
  /** Una cuenta cuya última corrida es más vieja que esto arranca de cero (`24h`). */
  window: Duration.optional(),
  onExhausted: z.array(StepNode).min(1),
})

export const PipelineDoc = z.strictObject({
  id: z.string().min(1),
  /** Para leerla: no cambia nada. */
  name: z.string().optional(),
  on: z.array(z.string().min(1)).min(1),
  scope: z.record(z.string(), z.unknown()).optional(),
  enabled: z.boolean().optional(),
  position: z.number().optional(),
  exclusive: z.boolean().optional(),
  /** Su clave de concurrencia, una plantilla sobre el payload (`{{lead_id}}`): ver `Pipeline.key`.
   *  Sin ella, la del engine (la task). */
  key: z.string().min(1).optional(),
  /** Los pasos son alternativas: corre sólo el primero cuyo `when` pasa (ver `Pipeline`). */
  firstMatch: z.boolean().optional(),
  ifRunning: z.enum(['wait', 'skip', 'interrupt']).optional(),
  /** Con `ifRunning: interrupt`: qué eventos interrumpen; los demás esperan. */
  interruptOn: z.array(EventFilterNode).optional(),
  ifPaused: z.enum(['supersede', 'wait']).optional(),
  ifQueued: z.enum(['replace', 'keep']).optional(),
  /** Las pipelines cuyo trabajo hace también ésta en la task: ver `Pipeline.supersedes`. */
  supersedes: z.array(z.string().min(1)).min(1).optional(),
  /** Tope de corridas por task: pasado `max`, corre `onExhausted` en vez de la pipeline. */
  maxRuns: MaxRunsNode.optional(),
  /** Topes de la cadena de eventos propios (profundidad, costo por origin): ver `LimitsNode`. */
  limits: LimitsNode.optional(),
  when: ConditionRows.optional(),
  /** Después del `when`: un modelo decide si la pipeline corre (ver `WhenTextNode`). */
  whenText: WhenTextNode.optional(),
  do: z.array(StepNode).min(1),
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
