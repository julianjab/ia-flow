import type { ConditionalProps } from '../condition/Conditional.js'
/**
 * Config declarativa de un agente respaldado por un LLM. Nació espejando `AgentDefinitionProps`
 * de ia-flow (`v2-platform/packages/engine-v2/src/engine/Agent.ts`); la parte de SALIDAS ya no:
 *
 * - `exits` (status + `when` + `comment`) → `routes`: cada salida lleva a pasos con input tipado,
 *   y la transición del board es una acción más (`updateIssue.bind({ status })`).
 * - `comment` → `report`: el cierre del turno es un paso propio, que corre ANTES que los destinos.
 * - `select_exit` + `submit_output` → una tool `submit_<salida>` por salida, cuyo schema es el
 *   input de sus destinos. Elegir la salida y entregar los datos son una sola llamada.
 * - `emitOn` → un `EmitAction` como destino de una ruta.
 * - `onProcess` → `onStart`, un paso que corre antes del provider.
 *
 * Las rutas del agente son la BASE de una cascada (paso > pipeline > agente > proyecto) — ver
 * `routing/ExitRoutes.ts`. Portar un agente de ia-flow: sus `exits` pasan a `routes` con
 * `updateIssue.bind({ status: set })` como destino.
 *
 * Vive en `src/`, no en `examples/`: es TypeScript puro, cero I/O, igual de "dominio" que
 * `Pipeline`/`Condition`/`Engine`. Lo que SÍ es infra — un `Provider` concreto que le pega a
 * una API real — vive afuera del paquete, nunca acá.
 *
 * Campos tipados por paridad de forma pero SIN runtime en este harness (documentado en cada
 * uno): worktrees, capacidad y verificación del engine son conceptos del engine real de ia-flow
 * que este paquete no modela.
 */
import type { EventFilterProps } from '../condition/EventFilter.js'
import type { Action, AllowedAction } from '../pipeline/actions/Action.js'
import type { Runnable } from '../pipeline/Runnable.js'
import type { ExitRoutes } from '../routing/ExitRoutes.js'
import type { AgentConversationPolicy } from './ConversationMemory.js'
import type { ProviderChoice } from './ProviderCandidate.js'
import type { ToolInputSchema } from './SchemaTool.js'
import type { AgentWaits } from './WaitTool.js'

export interface SystemPromptRef {
  id?: string
  text?: string
}

export type AgentVariableValue = string | { value: string; full?: string; description?: string }

/** Sin catálogo de MCP acá — a diferencia de `mcpCatalogIds` (ia-flow), esto viaja YA
 *  resuelto: lo que el Provider necesite para conectarse a ESE servidor. */
export interface McpServerRef {
  id: string
  config: Record<string, unknown>
}

// `TInput = any`: array heterogéneo de tools con distinto TInput cada una — mismo trade-off
// documentado en agent-engine (`DomainEvent<any>`).
export interface Tool<TInput = any> {
  name: string
  description: string
  inputSchema: Record<string, unknown>
  handler: (input: TInput) => Promise<string> | string
  /** Una llamada exitosa termina el turno del agente — las `submit_<salida>` que arma `Agent`.
   *  Un provider que soporte tools corta su loop ahí en vez de esperar un `end_turn`. */
  terminal?: boolean
  /** Tool terminal que cierra el turno como FALLA (`fail_turn`), no como una salida. Un provider
   *  no la cuenta al decidir si insistirle al modelo que elija una salida. */
  failure?: boolean
  /** Opera sobre el worktree de la task (`fs_*`, `bash_run`, …). No se le ofrece a un provider
   *  con workspace nativo (`Provider.workspace`): ése trabaja el worktree con sus propias tools. */
  workspace?: boolean
  /** Con qué se armó, si es una acción que quien la armó anotó: un provider que corre en otra
   *  máquina (un host remoto) la rearma ahí con esto, sobre SU worktree, en vez de llamarla acá. */
  origin?: ToolOrigin
}

/** La definición de una acción y las `options` con que se armó (las del YAML). Sólo JSON. */
export interface ToolOrigin {
  action: string
  options: Record<string, unknown>
}

export interface AgentDefinitionProps extends ConditionalProps, ExitRoutes {
  id: string
  /** Id de un `Provider` registrado en `providerRegistry`, con su `providerConfig`. Es el atajo
   *  de un solo candidato: o esto, o `providers`. */
  provider?: string
  /**
   * Varios providers candidatos, en orden de preferencia — cada uno con su config y, si hace
   * falta, su `when`/`whenText`. Al correr, el agente usa el primero elegible que tenga lugar
   * (bajo su `maxConcurrent`, y `canAccept`); si todos están llenos, espera al primero que se
   * libere. Al retomar una conversación, sigue en el provider que la armó.
   */
  providers?: ProviderChoice[]
  prompt: string
  /** Un brief por valor de un campo del evento, antepuesto al prompt al correr (ver `KeyedBriefs`):
   *  un paso por variante del agente, no uno por (razón × variante). */
  briefs?: KeyedBriefs
  /** Lo que el agente recibe cuando lo alcanza una ruta — disponible como `{{input.x}}` en el
   *  prompt. Un agente que también corre por evento (sin input) necesita campos opcionales. */
  input?: ToolInputSchema
  systemPrompts?: SystemPromptRef[]
  variables?: Record<string, AgentVariableValue>
  tools?: Tool[]
  /** Acciones que el modelo puede llamar como tools. Una con `sideEffects: 'write'` sólo entra
   *  con `action.allowWrite()` — escribir tiene que ser una decisión explícita del operador. */
  actions?: Array<Action | AllowedAction>
  /** Corre antes del provider — ej. sacar labels de un ciclo anterior (el `onProcess` de ia-flow),
   *  o preparar lo que el modelo no debería decidir (vincular la rama de la task al issue). Una
   *  lista corre en orden; si un paso tira, el agente no arranca. */
  onStart?: Runnable | Runnable[]
  /**
   * Qué eventos le pueden inyectar mientras corre: si llega uno que pasa algún filtro, lo lee
   * en su próxima vuelta (`ProviderRunContext.inbox`) y el evento no arranca otra corrida sobre
   * la task. Sin esto no acepta ninguno: lo que llega espera a que termine. El filtro es del
   * agente porque es él quien lo lee — y es TODO el filtro: las reglas no se evalúan para un
   * evento inyectado, así que acá va también lo que las reglas excluyen (ej. comentarios del
   * propio engine).
   */
  injects?: EventFilterProps[]
  /**
   * Qué eventos puede esperar a mitad de su turno (`wait_for_event`): la ejecución se pausa y el
   * agente sigue en la misma conversación cuando llega uno (o vence el plazo). Sin esto no espera.
   * Un agente que espera es una pausa más de la pipeline: va último en su lista de destinos.
   */
  waits?: AgentWaits
  /**
   * Retomar su conversación entre ejecuciones: el próximo evento de la misma conversación de origen
   * (`by`, p.ej. el hilo de Slack) sigue el historial guardado en vez de arrancar del prompt. Sin
   * esto, cada evento arranca de cero. Necesita que el engine tenga `conversations` (el puerto) y
   * un provider que sepa guardar (`Provider.keepConversation`); si no, corre como siempre.
   */
  conversation?: AgentConversationPolicy
  /** Cuántas corridas de este agente a la vez, entre todas las tasks (ver `EngineOptions.limits`). */
  maxConcurrent?: number
  providerConfig?: Record<string, unknown>
  mcpServers?: McpServerRef[]
  /** Los MCP que el agente nombra por id y el catálogo no tiene (no respondieron al armarlo, o
   *  faltó su secreto): corre sin ellos. Sólo para mostrarlo — no llegan al provider. */
  unavailableMcpServers?: string[]
  /** Si el paso tira y no hay `onError` en la cascada, seguir con el siguiente `Runnable` de la
   *  Pipeline en vez de abortarla — mismo campo que cualquier otro `Runnable`. */
  continueOnError?: boolean

  // --- Paridad de forma con AgentDefinitionProps de ia-flow, sin runtime en este harness ---
  /** Necesita `WorkspaceProvisionerPort` (worktrees) — no existe en este harness. */
  requiresBranch?: boolean
  allowBlocked?: boolean
  projectId?: string | null
  position?: number
  /** Comandos que correría el ENGINE en el worktree — necesita un ShellRunner + workspace. */
  verify?: string[]
}

/**
 * El brief según por qué corre el agente: el valor de `key` (una ruta del payload, ej. `reason`)
 * elige el texto de `texts`; sin ese valor, `texts.default`; sin `default`, ninguno. El texto va
 * antes del prompt y se interpola con él (`{{author}}`, `{{event.payload.x}}`).
 */
export interface KeyedBriefs {
  key: string
  texts: Record<string, string>
}
