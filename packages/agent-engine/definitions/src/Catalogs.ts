import type {
  Action,
  Agent,
  AllowedAction,
  FunctionActionProps,
  McpServerRef,
  ProviderRegistry,
  SystemPromptCatalog,
  Tool,
  ToolInputSchema,
} from '@ia-flow/agent-engine'
import type { DefinitionSource } from './DefinitionSource.js'
import type { EventCatalog, EventFieldSchema } from './EventCatalog.js'
import type { StepFactory } from './StepFactory.js'

/** Para quién se arma una acción que depende de dónde se usa. */
export interface ActionRequest {
  sourceId: string
  /** El agente que la recibe como tool, o dueño del paso (su `onStart`, sus rutas, su `report`). */
  agentId?: string
  /** Las `options` de la entrada en la definición. */
  options: Record<string, unknown>
}

/**
 * Una acción que se arma a pedido: por fuente (un board distinto), por agente (un comentario con
 * su nombre) o con opciones propias (qué comandos puede correr). Varias acciones de una entrada
 * sólo tienen sentido como tools de un agente.
 */
export type ActionProvider = (request: ActionRequest) => Action | Action[]

/** Lo que la app recibe para armar la tool de un subagente (`agents.<nombre>` de un agente). */
export interface SubagentRequest {
  sourceId: string
  /** El agente que lo declara (quien lo llama). */
  parent: {
    id: string
    /** Sus providers, en orden: el subagente corre con éstos, no con los del referido. */
    providers: Array<{ id: string; config?: Record<string, unknown> }>
    /** Sus actions, sin las que saca `withoutActions` ni las tools de sus subagentes: lo único
     *  que el subagente puede heredar (la app decide cuáles, p. ej. sólo las que no escriben). */
    actions: Array<Action | AllowedAction>
  }
  /** Las tools de disco del padre con las que puede escribir (`allowWrite`): sus mismas
   *  instancias. Vacío si sólo lee. */
  writes: Array<Action | AllowedAction>
  /** El nombre de la tool. */
  name: string
  description: string
  /** El agente referido, ya ajustado (`brief`, `exits`): de él salen el prompt y las salidas, no
   *  lo que puede hacer. */
  agent: Agent
  /** Los MCP del padre que hereda: la variante de lectura de cada uno (`readOnlyMcp`), sin los que
   *  saca `mcp: { <id>: false }`. */
  mcpServers: McpServerRef[]
  maxConcurrent?: number
  timeoutMinutes?: number
  maxToolRounds?: number
  /** Dónde está declarado, para los errores. */
  where: string
}

/** Arma la tool de un subagente; la app decide qué puede hacer y dónde corre. */
export type SubagentProvider = (request: SubagentRequest) => Action

/**
 * Las fuentes de la app por id, para el `ref` de un subagente que vive en otra
 * (`agents.<nombre>.ref: <fuente>/<agente>`). Se leen al armar al padre, no antes: el orden en que
 * la app arma sus fuentes no importa.
 */
export interface SourceDirectory {
  /** Los ids de las fuentes, para decir cuáles hay. */
  ids(): string[]
  /** La fuente `id` (sus definiciones y su versión), o `undefined` si no hay. */
  get(id: string): DefinitionSource | undefined
}

/** Un host al que los pasos `http` le hablan por nombre, con su credencial. */
export interface HttpConnection {
  /** Ej. `https://api.github.com`. El path de cada paso se agrega acá: no puede cambiar el host. */
  baseUrl: string
  /** Los headers de cada request (ej. el token, que puede vencer: se piden en cada una). */
  headers?: () => Record<string, string> | Promise<Record<string, string>>
  /** Default: el `fetch` global. */
  fetch?: typeof fetch
}

/** Un registry de tools por nombre (ej. un `ToolRegistry` de `@ia-flow/github-tools`). */
export interface ToolLookup {
  get(name: string): Tool
}

/**
 * Lo que una definición nombra y la app registra en código. Una definición nunca trae funciones: una acción,
 * una tool, un schema de input o cómo se arma el input de un `onError` a partir del error se
 * referencian por nombre acá.
 */
export interface Catalogs {
  /** Los providers que los agentes nombran en `provider`. Default: el `providerRegistry` global. */
  providers?: ProviderRegistry
  /** Acciones por nombre: `{ action: postComment, with: {...} }`. Una fija, o una que se arma a
   *  pedido (`ActionProvider`). */
  actions?: Record<string, Action | ActionProvider>
  /** Servidores MCP por id, para `mcpServers:` de un agente. */
  mcpServers?: Record<string, McpServerRef>
  /** Las tools de los subagentes (`agents:` de un agente). Sin esto, un agente que declara
   *  subagentes no carga. */
  subagents?: SubagentProvider
  /** Las otras fuentes de la app: sin esto, el `ref` de un subagente sólo mira su propia fuente. */
  sources?: SourceDirectory
  /** La variante de lectura de un MCP del catálogo (él mismo, otro id o `undefined` si no tiene):
   *  un subagente sólo hereda ésa. Sin esto, ningún MCP llega a un subagente. */
  readOnlyMcp?: (id: string) => string | undefined
  /** Funciones para `{ function: <nombre> }` (un `FunctionAction`). */
  functions?: Record<string, FunctionActionProps['fn']>
  /** Tools por nombre, para `tools:` de un agente. */
  tools?: Record<string, Tool> | ToolLookup
  /** El input de un destino o del reporte de un `onError`, a partir del error. */
  mappers?: Record<string, (err: Error) => unknown>
  /** Schemas por nombre, para el `input:` de un agente. */
  schemas?: Record<string, ToolInputSchema>
  /** Los system prompts que un agente referencia por `id`. */
  systemPrompts?: SystemPromptCatalog
  /** Las conexiones que nombra un paso `http` (`connection: github`): a qué host va y con qué
   *  credencial. El secreto vive acá, en código; la definición sólo pone el path. */
  connections?: Record<string, HttpConnection>
  /** Tipos de paso propios, además de los incluidos (`agent`, `action`, `emit`, `http`, `pause`,
   *  `function`). */
  steps?: StepFactory[]
  /** Los eventos que la app publica y sus campos: con él, el `field` de un `when` que ningún
   *  evento de `on` trae no carga (o avisa, con `unknownWhenField: warn`). Sin catálogo, no se
   *  valida. Los `events/` de la fuente se suman encima. */
  events?: EventCatalog
  /** Los campos que un evento del engine (`agent.<id>.<salida>`, `pipeline.<id>.exhausted`) hereda
   *  del evento de la app que lo originó (`INHERITED_PAYLOAD_KEYS` de `deriveEvent`), con sus
   *  tipos: con ellos, un `when` sobre `item.labels` en un flujo de una salida carga. */
  inheritedFields?: readonly EventFieldSchema[]
  /** Los tipos que la app publica sin declararlos en `events` (un webhook crudo, `github.*`): un
   *  `on` que pasa esto no avisa como "nadie lo publica" (`unknownTriggers`). */
  publishedOutside?: (type: string) => boolean
  /** Qué hacer con un campo que el catálogo no conoce. Default: `error`. */
  unknownWhenField?: 'error' | 'warn'
}

/** Lo que `catalog` tiene bajo `name`, o un error que dice qué hay. */
export function lookup<T>(catalog: Record<string, T> | undefined, name: string, kind: string): T {
  const found = catalog?.[name]
  if (found === undefined) {
    const available = Object.keys(catalog ?? {})
    throw new Error(
      `no hay ${kind} "${name}" en el catálogo${available.length > 0 ? ` — hay: ${available.join(', ')}` : ' (está vacío)'}`,
    )
  }
  return found
}
