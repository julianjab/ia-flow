import {
  type Action,
  Agent,
  AllowedAction,
  Condition,
  type ConditionRow,
  END,
  type ErrorRoute,
  type ExitDefaults,
  type ExitRoute,
  type InterruptRoute,
  type MaxRunsProps,
  type McpServerRef,
  Pipeline,
  type RouteTarget,
  type RouteTo,
  type Runnable,
  StaticPipelineSource,
  type Tool,
  type ToolInputSchema,
  type WhenText,
} from '@ia-flow/agent-engine'
import { createLogger } from '@ia-flow/telemetry'
import { z } from 'zod'
import { type Catalogs, lookup, type ToolLookup } from './Catalogs.js'
import { EventCatalog, type EventSchema } from './EventCatalog.js'
import { located } from './located.js'
import type { AgentVariant, StepBuildContext } from './StepFactory.js'
import { StepFactoryRegistry } from './StepFactoryRegistry.js'
import {
  type AgentDoc,
  durationMs,
  type ErrorRouteNode,
  type EventDoc,
  type ExitRouteNode,
  type InterruptRouteNode,
  type PipelineDoc,
  type SourceDoc,
  type WhenTextNode,
} from './schema.js'

/** Un documento con el archivo del que salió. */
export interface Located<T> {
  path: string
  doc: T
}

/** Lo que se leyó de la carpeta de una fuente. */
export interface SourceDocs {
  /** El id de la fuente: lo decide el datasource (o quien lo monta). */
  id: string
  source: Located<SourceDoc>
  agents: Located<AgentDoc>[]
  pipelines: Located<PipelineDoc>[]
  /** Los eventos que la fuente declara (`events/`): se suman al catálogo de la app. */
  events?: Located<EventDoc>[]
}

const RefNode = z.strictObject({ ref: z.string().min(1) })

type DefaultsNode = {
  onError?: z.infer<typeof ErrorRouteNode> | null
  onInterrupt?: z.infer<typeof InterruptRouteNode> | null
  report?: Record<string, unknown> | null
}

/**
 * Arma la fuente de pipelines de una carpeta (`StaticPipelineSource` con su id y sus
 * defaults) a partir de sus documentos: agentes (uno por id, compartido por todas las
 * pipelines de la fuente), pipelines y los defaults de la fuente. Cada paso lo arma su factory
 * (`StepFactoryRegistry`); `{ ref: <id> }` reusa un paso ya declarado antes en el `do` de la
 * misma pipeline. Se usa una vez por carga.
 */
export class SourceBuilder {
  readonly log = createLogger('agent-engine.definitions')
  private readonly steps: StepFactoryRegistry
  private sourceId = ''
  private sourceSystemPrompts: NonNullable<SourceDoc['systemPrompts']> = []
  private readonly agentDocs = new Map<string, Located<AgentDoc>>()
  private readonly agents = new Map<string, Agent>()
  private readonly building = new Set<string>()
  /** El catálogo de la app más los eventos de la fuente; sin ninguno, no se validan campos. */
  private events?: EventCatalog

  constructor(private readonly catalogs: Catalogs = {}) {
    this.steps = new StepFactoryRegistry(catalogs.steps)
  }

  build(docs: SourceDocs): StaticPipelineSource {
    this.sourceId = docs.id
    this.sourceSystemPrompts = docs.source.doc.systemPrompts ?? []
    this.events = this.eventCatalog(docs.events ?? [])
    for (const located of docs.agents) {
      const existing = this.agentDocs.get(located.doc.id)
      if (existing) {
        throw new Error(
          `${located.path}: el agente "${located.doc.id}" ya está definido en ${existing.path}`,
        )
      }
      this.agentDocs.set(located.doc.id, located)
    }
    const pipelines = docs.pipelines.map((located) => this.pipeline(located))
    const { path, doc } = docs.source
    const context = this.context(path, new Map())
    return located(
      path,
      () =>
        new StaticPipelineSource(pipelines, {
          id: this.sourceId,
          defaults: this.defaults(doc, context, path),
          capabilities: this.capabilities(doc, context, path),
        }),
    )
  }

  /** El agente de la fuente: el compartido, o una instancia propia de un paso (`variant`). */
  private agent(id: string, variant?: AgentVariant): Agent {
    const built = variant ? undefined : this.agents.get(id)
    if (built) return built
    const located = this.agentDocs.get(id)
    if (!located) {
      throw new Error(
        `no hay un agente "${id}" en agents/ — hay: ${[...this.agentDocs.keys()].join(', ') || 'ninguno'}`,
      )
    }
    if (this.building.has(id)) {
      throw new Error(`${located.path}: el agente "${id}" se referencia a sí mismo al armarse`)
    }
    this.building.add(id)
    const agent = this.buildAgent(located, variant)
    this.building.delete(id)
    if (!variant) this.agents.set(id, agent)
    return agent
  }

  private buildAgent({ path, doc }: Located<AgentDoc>, variant: AgentVariant = {}): Agent {
    const context = this.context(path, new Map(), doc.id)
    const where = (rel: string) => `${path}: ${rel}`
    return located(
      path,
      () =>
        new Agent(
          {
            id: doc.id,
            ...(doc.provider ? { provider: doc.provider } : {}),
            ...(doc.providers
              ? {
                  providers: doc.providers.map((choice, i) => ({
                    id: choice.id,
                    ...(choice.config ? { config: choice.config } : {}),
                    when: Condition.fromRows(choice.when),
                    ...located(where(`providers[${i}].whenText`), () =>
                      this.whenText(choice.whenText),
                    ),
                  })),
                }
              : {}),
            prompt: variant.brief ? `${variant.brief.trim()}\n\n${doc.prompt}` : doc.prompt,
            ...(doc.input ? { input: this.input(doc.input) } : {}),
            systemPrompts: this.agentSystemPrompts(
              [...this.sourceSystemPrompts, ...(doc.systemPrompts ?? [])],
              doc.id,
            ),
            variables: doc.variables,
            tools: doc.tools?.map((name) => this.tool(name)),
            actions: this.stepActions(
              doc.actions?.flatMap((entry) =>
                this.agentActions(entry, doc.id, doc.allowWrites ?? false),
              ),
              variant.withoutActions,
              doc.id,
            ),
            onStart: doc.onStart?.map((node, i) => context.step(node, where(`onStart[${i}]`))),
            injects: doc.injects?.map((filter, i) => ({
              on: filter.on,
              when: this.conditions(filter.on, filter.when, where(`injects[${i}].when`)),
            })),
            ...(doc.waits ? { waits: doc.waits } : {}),
            ...(doc.maxConcurrent !== undefined ? { maxConcurrent: doc.maxConcurrent } : {}),
            providerConfig: doc.providerConfig,
            mcpServers: this.mcpServers(doc.mcpServers, where('mcpServers')),
            ...this.unavailableMcpServers(doc.mcpServers),
            continueOnError: doc.continueOnError,
            when: Condition.and(Condition.fromRows(doc.when), variant.when ?? []),
            ...(variant.whenText
              ? { whenText: variant.whenText }
              : located(where('whenText'), () => this.whenText(doc.whenText))),
            routes: this.exitRoutes(doc.routes, context, where('routes')) as Record<
              string,
              ExitRoute
            >,
            ...this.defaults(doc, context, path),
            ...(variant.withoutReport ? { report: null } : {}),
          },
          this.catalogs.providers,
          this.catalogs.systemPrompts,
        ),
    )
  }

  private pipeline({ path, doc }: Located<PipelineDoc>): Pipeline {
    const local = new Map<string, Runnable>()
    const context = this.context(path, local, undefined, doc.on)
    const steps = doc.do.map((node, i) => {
      const step = context.step(node, `${path}: do[${i}]`)
      if (step.id) local.set(step.id, step)
      return step
    })
    const routes = Object.fromEntries(
      Object.entries(doc.routes ?? {}).map(([agentId, override]) => [
        agentId,
        {
          routes: this.exitRoutes(override.routes, context, `${path}: routes.${agentId}.routes`),
          ...this.defaults(override, context, `${path}: routes.${agentId}`),
        },
      ]),
    )
    return located(
      path,
      () =>
        new Pipeline({
          id: doc.id,
          on: doc.on,
          scope: doc.scope,
          enabled: doc.enabled,
          position: doc.position,
          exclusive: doc.exclusive,
          ...(doc.key ? { key: doc.key } : {}),
          firstMatch: doc.firstMatch,
          ifRunning: doc.ifRunning,
          ...(doc.interruptOn
            ? {
                interruptOn: doc.interruptOn.map((filter, i) => ({
                  on: filter.on,
                  when: this.conditions(filter.on, filter.when, `${path}: interruptOn[${i}].when`),
                })),
              }
            : {}),
          ifPaused: doc.ifPaused,
          ifQueued: doc.ifQueued,
          ...(doc.supersedes ? { supersedes: doc.supersedes } : {}),
          ...(doc.maxRuns ? { maxRuns: this.maxRuns(doc.maxRuns, context, path) } : {}),
          ...(doc.limits ? { limits: doc.limits } : {}),
          when: this.conditions(doc.on, doc.when, `${path}: when`),
          ...located(`${path}: whenText`, () => this.whenText(doc.whenText)),
          do: steps,
          routes,
          ...this.defaults(doc, context, path),
        }),
    )
  }

  /** El `maxRuns` de una pipeline: sus filtros como los de `interruptOn`, y `onExhausted` armado
   *  como cualquier paso. */
  private maxRuns(
    node: NonNullable<PipelineDoc['maxRuns']>,
    context: StepBuildContext,
    path: string,
  ): MaxRunsProps {
    const filters = (nodes: typeof node.counts, name: string) =>
      (nodes ?? []).map((filter, i) => ({
        on: filter.on,
        when: this.conditions(filter.on, filter.when, `${path}: maxRuns.${name}[${i}].when`),
      }))
    return {
      max: node.max,
      ...(node.counter !== undefined ? { counter: node.counter } : {}),
      counts: filters(node.counts, 'counts'),
      resetOn: filters(node.resetOn, 'resetOn'),
      ...(node.window !== undefined ? { windowMs: durationMs(node.window) } : {}),
      onExhausted: node.onExhausted.map((step, i) =>
        context.step(step, `${path}: maxRuns.onExhausted[${i}]`),
      ),
    }
  }

  private context(
    path: string,
    local: Map<string, Runnable>,
    agentId?: string,
    on?: readonly string[],
  ): StepBuildContext {
    const make = (where: string): StepBuildContext => ({
      catalogs: this.catalogs,
      sourceId: this.sourceId,
      ...(agentId !== undefined ? { agentId } : {}),
      where,
      ...(on !== undefined ? { on } : {}),
      step: (node, at) => this.step(node, at, local, make(at)),
      routeTo: (node, at) => this.routeTo(node, make(at)),
      agent: (id, variant) => located(where, () => this.agent(id, variant)),
      action: (name, options) => this.action(name, agentId, options),
      whenText: (node) => located(`${where}: whenText`, () => this.whenText(node)),
    })
    return make(path)
  }

  private step(
    node: unknown,
    where: string,
    local: Map<string, Runnable>,
    context: StepBuildContext,
  ): Runnable {
    if (typeof node !== 'object' || node === null || Array.isArray(node)) {
      throw new Error(`${where}: un paso es un objeto (ej. { action: postComment })`)
    }
    const ref = RefNode.safeParse(node)
    if (ref.success) {
      const step = local.get(ref.data.ref)
      if (!step) {
        throw new Error(
          `${where}: no hay un paso con id "${ref.data.ref}" antes en el do de esta pipeline`,
        )
      }
      return step
    }
    // El `when` de cualquier paso (`CommonStepShape`) mira el payload del evento de la pipeline,
    // salvo `item.*` dentro de un `forEach` (ahí `item` es el elemento). Se valida acá, antes de la
    // factory: un tipo de paso nuevo lo hereda sin hacer nada.
    const raw = node as Record<string, unknown>
    if (context.on && Array.isArray(raw.when)) {
      const rows = raw.when as ConditionRow[]
      const paths = this.fieldPaths(rows).filter(
        (field) => !('forEach' in raw && field.startsWith('item.')),
      )
      this.checkFields(context.on, paths, `${where}: when`)
    }
    return this.steps.create(raw, context)
  }

  /** Las condiciones de un `when`, con sus campos validados contra los eventos de `on`. */
  private conditions(
    on: readonly string[] | undefined,
    rows: ConditionRow[] | undefined,
    where: string,
  ): Condition[] {
    if (on && rows) this.checkFields(on, this.fieldPaths(rows), where)
    return Condition.fromRows(rows)
  }

  /** Lo que miran unas filas: `field` y `valueFrom` de cada hoja, abriendo los grupos. */
  private fieldPaths(rows: ConditionRow[]): string[] {
    return Condition.leafRows(rows).flatMap((row) =>
      row.valueFrom !== undefined ? [row.field, row.valueFrom] : [row.field],
    )
  }

  /** Un campo que ningún evento de `on` trae rompe la carga —o avisa, según `unknownWhenField`. */
  private checkFields(on: readonly string[], paths: string[], where: string): void {
    if (!this.events) return
    const problems = this.events.unknownFields(on, paths)
    if (problems.length === 0) return
    const text = problems.map((p) => `"${p.path}" ${p.reason}`).join('; ')
    if (this.catalogs.unknownWhenField === 'warn') {
      this.log.warn(`${where}: ${text}`)
      return
    }
    throw new Error(`${where}: ${text}`)
  }

  /** El catálogo de la app con los eventos de la fuente encima. `extends` suma los campos de un
   *  evento ya conocido (de la app o declarado antes en la misma fuente). */
  private eventCatalog(docs: Located<EventDoc>[]): EventCatalog | undefined {
    const base = this.catalogs.events
    if (!base && docs.length === 0) return undefined
    let catalog = base ?? new EventCatalog()
    for (const { path, doc } of docs) {
      const parent = doc.extends === undefined ? undefined : catalog.get(doc.extends)
      if (doc.extends !== undefined && !parent) {
        throw new Error(
          `${path}: el evento "${doc.id}" extiende "${doc.extends}", que no está en el catálogo`,
        )
      }
      const own = Object.entries(doc.fields ?? {}).map(([field, spec]) => ({
        path: field,
        type: typeof spec === 'string' ? spec : spec.type,
      }))
      const schema: EventSchema = {
        type: doc.id,
        fields: [...(parent?.fields ?? []), ...own],
        ...(doc.open || parent?.open ? { open: true } : {}),
      }
      catalog = catalog.with([schema])
    }
    return catalog
  }

  private routeTo(node: unknown, context: StepBuildContext): RouteTo | undefined {
    if (node === undefined) return undefined
    const target = (entry: unknown, at: string): RouteTarget =>
      entry === 'end' ? END : context.step(entry, at)
    if (Array.isArray(node)) {
      return node.map((entry, i) => target(entry, `${context.where}[${i}]`))
    }
    return target(node, context.where)
  }

  private exitRoutes(
    routes: Record<string, z.infer<typeof ExitRouteNode> | null> | undefined,
    context: StepBuildContext,
    where: string,
  ): Record<string, ExitRoute | null> | undefined {
    if (!routes) return undefined
    return Object.fromEntries(
      Object.entries(routes).map(([name, route]) => {
        if (route === null) return [name, null]
        const to = context.routeTo(route.to, `${where}.${name}.to`)
        return [
          name,
          {
            ...(route.when !== undefined ? { when: route.when } : {}),
            ...(to !== undefined ? { to } : {}),
            ...(route.report !== undefined
              ? {
                  report:
                    route.report === null
                      ? null
                      : context.step(route.report, `${where}.${name}.report`),
                }
              : {}),
          },
        ]
      }),
    )
  }

  private capabilities(
    doc: SourceDoc,
    context: StepBuildContext,
    where: string,
  ): Record<string, Runnable> {
    return Object.fromEntries(
      Object.entries(doc.capabilities ?? {}).map(([name, node]) => [
        name,
        context.step(node, `${where}: capabilities.${name}`),
      ]),
    )
  }

  /** Las actions del agente sin las que el paso le saca (`withoutActions`). Nombrar una que no
   *  tiene es un error de la config, no algo que se ignora callado. */
  private stepActions(
    actions: Array<Action | AllowedAction> | undefined,
    without: string[] | undefined,
    agentId: string,
  ): Array<Action | AllowedAction> | undefined {
    if (!without?.length) return actions
    // Una con `allowWrite` viene envuelta: su id es el de la action de adentro.
    const idOf = (entry: Action | AllowedAction) =>
      entry instanceof AllowedAction ? entry.action.id : entry.id
    const ids = new Set((actions ?? []).map(idOf))
    const unknown = without.filter((id) => !ids.has(id))
    if (unknown.length) {
      throw new Error(
        `withoutActions nombra ${unknown.join(', ')}, que no son actions del agente ${agentId}`,
      )
    }
    return actions?.filter((entry) => !without.includes(idOf(entry)))
  }

  private defaults(node: DefaultsNode, context: StepBuildContext, where: string): ExitDefaults {
    return {
      ...(node.onError !== undefined
        ? {
            onError: node.onError === null ? null : this.errorRoute(node.onError, context, where),
          }
        : {}),
      ...(node.onInterrupt !== undefined
        ? {
            onInterrupt:
              node.onInterrupt === null
                ? null
                : this.interruptRoute(node.onInterrupt, context, where),
          }
        : {}),
      ...(node.report !== undefined
        ? {
            report: node.report === null ? null : context.step(node.report, `${where}: report`),
          }
        : {}),
    }
  }

  private interruptRoute(
    node: z.infer<typeof InterruptRouteNode>,
    context: StepBuildContext,
    where: string,
  ): InterruptRoute {
    const to = context.routeTo(node.to, `${where}: onInterrupt.to`)
    return to !== undefined ? { to } : {}
  }

  private errorRoute(
    node: z.infer<typeof ErrorRouteNode>,
    context: StepBuildContext,
    where: string,
  ): ErrorRoute {
    const to = context.routeTo(node.to, `${where}: onError.to`)
    const mapper = (name: string) =>
      located(`${where}: onError`, () => lookup(this.catalogs.mappers, name, 'un mapper'))
    return {
      ...(to !== undefined ? { to } : {}),
      ...(node.input ? { input: mapper(node.input) } : {}),
      ...(node.report ? { report: mapper(node.report) } : {}),
    }
  }

  private tool(name: string): Tool {
    const tools = this.catalogs.tools
    if (tools && typeof (tools as ToolLookup).get === 'function') {
      return (tools as ToolLookup).get(name)
    }
    return lookup(tools as Record<string, Tool> | undefined, name, 'una tool')
  }

  /**
   * Un `whenText` del YAML, con sus system prompts resueltos a texto: por id, uno del
   * `source.yaml` (con ese `id`) o del catálogo; inline, `{ text }`. Un id que no existe se omite
   * con un aviso: el gate corre sin él.
   */
  private whenText(node: WhenTextNode | undefined): { whenText?: WhenText } {
    if (node === undefined) return {}
    if (typeof node === 'string') return { whenText: { text: node } }
    const systemPrompts = (node.systemPrompts ?? []).flatMap((ref) => {
      if (typeof ref !== 'string') return [ref.text]
      const text = this.systemPrompt(ref, 'el whenText')
      return text === undefined ? [] : [text]
    })
    return {
      whenText: {
        text: node.text,
        ...(systemPrompts.length > 0 ? { systemPrompts } : {}),
      },
    }
  }

  /**
   * Los system prompts de un agente, con los que nombra por `id` (sin `text`) ya resueltos: uno de
   * la fuente con ese `id`, o del catálogo (ej. los que define la config de una app). Un id que no
   * existe se omite con un aviso, como un MCP que no está: el agente corre sin ese bloque.
   */
  private agentSystemPrompts(
    refs: NonNullable<SourceDoc['systemPrompts']>,
    agentId: string,
  ): NonNullable<SourceDoc['systemPrompts']> {
    return refs.flatMap((ref) => {
      if (ref.text !== undefined || ref.id === undefined) return [ref]
      const text = this.systemPrompt(ref.id, `el agente "${agentId}"`)
      return text === undefined ? [] : [{ id: ref.id, text }]
    })
  }

  /** El texto del system prompt `id`: de la fuente o del catálogo. Si no está, avisa (a nombre de
   *  `who`) y devuelve undefined. */
  private systemPrompt(id: string, who: string): string | undefined {
    const own = this.sourceSystemPrompts.find((ref) => ref.id === id)?.text
    const found = own ?? this.catalogs.systemPrompts?.resolve(id)
    if (found === undefined) {
      const declared = this.sourceSystemPrompts.flatMap((ref) => (ref.id ? [ref.id] : []))
      this.log.warn(
        `fuente "${this.sourceId}": ${who} nombra el system prompt "${id}", que no está${declared.length > 0 ? ` (la fuente declara: ${declared.join(', ')})` : ''} ni en el catálogo — corre sin él`,
      )
    }
    return found
  }

  /** La acción `name` del catálogo — armada para esta fuente y agente si es un `ActionProvider`. */
  private action(
    name: string,
    agentId: string | undefined,
    options: Record<string, unknown> | undefined,
  ): Action | Action[] {
    const entry = lookup(this.catalogs.actions, name, 'una acción')
    if (typeof entry === 'function') {
      return entry({
        sourceId: this.sourceId,
        ...(agentId !== undefined ? { agentId } : {}),
        options: options ?? {},
      })
    }
    if (options) throw new Error(`la acción "${name}" es fija: no acepta \`options\``)
    return entry
  }

  private agentActions(
    entry: NonNullable<AgentDoc['actions']>[number],
    agentId: string,
    allowWrites: boolean,
  ): Array<Action | AllowedAction> {
    const {
      action: name,
      with: fixed,
      options,
      allowWrite,
    } = typeof entry === 'string' ? { action: entry } : entry
    return [this.action(name, agentId, options)].flat().map((action) => {
      const bound = fixed ? action.bind(fixed as Partial<unknown>) : action
      return allowWrite || allowWrites ? bound.allowWrite() : bound
    })
  }

  /** `input` por nombre de schema, o los campos inline. */
  private input(input: NonNullable<AgentDoc['input']>): ToolInputSchema {
    if (typeof input === 'string') return lookup(this.catalogs.schemas, input, 'un schema')
    const shape = Object.fromEntries(
      Object.entries(input).map(([name, field]) => {
        let schema: z.ZodType =
          field.type === 'number' ? z.number() : field.type === 'boolean' ? z.boolean() : z.string()
        if (field.description) schema = schema.describe(field.description)
        if (field.optional) schema = schema.optional()
        return [name, schema] as const
      }),
    )
    return z.strictObject(shape) as unknown as ToolInputSchema
  }

  /** Los ids que el agente nombra y el catálogo no tiene (ver `mcpServers`). */
  private unavailableMcpServers(refs: AgentDoc['mcpServers']): {
    unavailableMcpServers?: string[]
  } {
    const missing = (refs ?? []).filter(
      (ref): ref is string => typeof ref === 'string' && !this.catalogs.mcpServers?.[ref],
    )
    return missing.length > 0 ? { unavailableMcpServers: missing } : {}
  }

  /** Los MCP del agente: los inline, y los del catálogo por id. Un id que el catálogo no tiene (ej.
   *  un servidor que no respondió al arrancar) se omite con un aviso: el agente corre sin él. */
  private mcpServers(refs: AgentDoc['mcpServers'], where: string): McpServerRef[] | undefined {
    if (!refs) return undefined
    return refs.flatMap((ref) => {
      if (typeof ref !== 'string') return [ref]
      const server = this.catalogs.mcpServers?.[ref]
      if (!server) {
        this.log.warn(`${where}: el MCP "${ref}" no está en el catálogo — el agente corre sin él`)
        return []
      }
      return [server]
    })
  }
}
