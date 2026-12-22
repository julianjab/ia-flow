import {
  type Action,
  Agent,
  AllowedAction,
  Condition,
  type ConditionRow,
  DONE_EXIT,
  END,
  ERROR_STEP,
  type ErrorRoute,
  type EventFilterProps,
  type ExitDefaults,
  type ExitRoute,
  type ExitRoutes,
  type IfQueued,
  type IfQueuedRule,
  type InterruptRoute,
  type MaxRunsProps,
  type McpServerRef,
  Pipeline,
  type ProjectDefaults,
  type RouteTarget,
  type RouteTo,
  type Runnable,
  StaticPipelineSource,
  type Tool,
  type ToolInputSchema,
  type WhenText,
  withMembers,
} from '@ia-flow/agent-engine'
import { createLogger } from '@ia-flow/telemetry'
import { z } from 'zod'
import { type Catalogs, lookup, type ToolLookup } from './Catalogs.js'
import { resolveConditionRefs } from './conditionRefs.js'
import { conversationalAgents } from './conversational.js'
import type { EventCatalog } from './EventCatalog.js'
import { located } from './located.js'
import type { AgentVariant, StepBuildContext } from './StepFactory.js'
import { StepFactoryRegistry } from './StepFactoryRegistry.js'
import {
  type AgentDoc,
  type ConditionsDoc,
  durationMs,
  type ErrorRouteNode,
  type EventDoc,
  type ExitRouteNode,
  type InterruptRouteNode,
  type PipelineDoc,
  type PoliciesDoc,
  type PolicyNode,
  type SourceDoc,
  SubagentName,
  type WhenTextNode,
} from './schema.js'
import { sourceEventCatalog } from './sourceEvents.js'
import { type UnknownTrigger, unknownTriggers, unknownTriggersWarning } from './triggers.js'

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
  /** Archivos de condiciones con nombre (`conditions/*.yaml`), además de las de `source`. */
  conditions?: Located<ConditionsDoc>[]
  /** Archivos de políticas con nombre, además de las de `source`. */
  policies?: Located<PoliciesDoc>[]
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
  private sourcePath = ''
  private policies: NonNullable<SourceDoc['policies']> = {}
  /** Dónde está cada política con nombre: `source` o su archivo. */
  private readonly policyPaths = new Map<string, string>()
  private readonly agentDocs = new Map<string, Located<AgentDoc>>()
  private readonly agents = new Map<string, Agent>()
  private readonly building = new Set<string>()
  /** Los agentes conversacionales (`conversationalAgents`): no admiten subagentes que escriben. */
  private conversational = new Map<string, string[]>()
  /** El catálogo de la app más los eventos de la fuente; sin ninguno, no se validan campos. */
  private events?: EventCatalog
  /** Dónde la fuente usa la forma vieja `routes` (core v3: `exits`/`outcomes`), sin repetir: un
   *  agente se arma una vez por paso con `brief`, y no tiene que avisar una vez por paso. */
  readonly deprecations = new Set<string>()
  /** Los `on` que nadie conocido publica (`unknownTriggers`): un aviso por carga. */
  unknownTriggers: UnknownTrigger[] = []

  constructor(private readonly catalogs: Catalogs = {}) {
    this.steps = new StepFactoryRegistry(catalogs.steps)
  }

  /** Las otras fuentes que leyó esta carga: las de un subagente con `ref: <fuente>/<agente>`. Su
   *  versión es parte de la de esta fuente (`DefinitionPipelineSource`). */
  readonly usedSources = new Set<string>()
  /** El builder de cada otra fuente leída, sólo con sus agentes (sin sus pipelines). */
  private readonly foreign = new Map<string, SourceBuilder>()

  build(raw: SourceDocs): StaticPipelineSource {
    const docs = this.load(raw)
    const pipelines = docs.pipelines.map((located) => this.pipeline(located))
    this.warnDeprecations()
    const { path, doc } = docs.source
    const context = this.context(path, new Map())
    return located(
      path,
      () =>
        new StaticPipelineSource(pipelines, {
          id: this.sourceId,
          defaults: this.projectDefaults(doc, context, path),
          capabilities: this.capabilities(doc, context, path),
        }),
    )
  }

  /** Lo de la fuente que un agente necesita para armarse: su id, sus system prompts, sus
   *  políticas, sus agentes y su catálogo de eventos. Sin armar ninguna pipeline. */
  private load(raw: SourceDocs, quiet = false): SourceDocs {
    // Los `ref` a condiciones con nombre se resuelven antes que nada: lo demás ve árboles sin `ref`.
    const docs = resolveConditionRefs(raw)
    this.sourceId = docs.id
    this.sourceSystemPrompts = docs.source.doc.systemPrompts ?? []
    this.sourcePath = docs.source.path
    this.policies = this.namedPolicies(docs)
    for (const located of docs.agents) {
      const existing = this.agentDocs.get(located.doc.id)
      if (existing) {
        throw new Error(
          `${located.path}: el agente "${located.doc.id}" ya está definido en ${existing.path}`,
        )
      }
      this.agentDocs.set(located.doc.id, located)
    }
    this.conversational = conversationalAgents(docs)
    this.events = sourceEventCatalog(docs, this.catalogs)
    this.unknownTriggers = unknownTriggers(docs, this.events, this.catalogs.publishedOutside)
    if (!quiet && this.unknownTriggers.length > 0) {
      this.log.warn(`${this.sourceId}: ${unknownTriggersWarning(this.unknownTriggers)}`)
    }
    return docs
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
            ...(variant.briefs ? { briefs: variant.briefs } : {}),
            ...(doc.input ? { input: this.input(doc.input) } : {}),
            systemPrompts: this.agentSystemPrompts(
              [...this.sourceSystemPrompts, ...(doc.systemPrompts ?? [])],
              doc.id,
            ),
            variables: doc.variables,
            tools: doc.tools?.map((name) => this.tool(name)),
            actions: this.withSubagents(
              doc,
              this.stepActions(
                doc.actions?.flatMap((entry) =>
                  this.agentActions(entry, doc.id, doc.allowWrites ?? false),
                ),
                variant.withoutActions,
                doc.id,
              ),
              path,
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
            routes: this.offeredExits(
              this.agentExits(doc, context, path),
              doc,
              variant.exits,
              context,
              path,
            ),
            ...this.defaults(doc, context, path),
            ...(variant.withoutReport ? { report: null } : {}),
          },
          this.catalogs.providers,
          this.catalogs.systemPrompts,
        ),
    )
  }

  /**
   * Las salidas del agente como rutas base del core: de `exits` (la forma v3: `description` →
   * `when`, `default` → `to`, `input`, `report`), o de `routes` (la forma vieja), con un aviso.
   * Las dos a la vez no cargan: serían dos vocabularios.
   */
  private agentExits(
    doc: AgentDoc,
    context: StepBuildContext,
    path: string,
  ): Record<string, ExitRoute> {
    if (doc.exits && doc.routes) {
      throw new Error(`${path}: exits y routes a la vez — las salidas van en exits`)
    }
    if (doc.routes) {
      this.deprecations.add(`${path}: routes`)
      return this.exitRoutes(doc.routes, context, `${path}: routes`) as Record<string, ExitRoute>
    }
    return Object.fromEntries(
      Object.entries(doc.exits ?? {}).map(([name, exit]) => {
        const where = `${path}: exits.${name}`
        const to = context.routeTo(exit.default, `${where}.default`)
        const input = exit.input
        return [
          name,
          {
            ...(exit.description !== undefined ? { when: exit.description } : {}),
            ...(to !== undefined ? { to } : {}),
            ...(input ? { input: located(`${where}.input`, () => this.input(input)) } : {}),
            ...(exit.report !== undefined
              ? {
                  report:
                    exit.report === null ? null : context.step(exit.report, `${where}.report`),
                }
              : {}),
          },
        ]
      }),
    )
  }

  /** Un aviso por carga, no uno por lugar: cuántos lugares usan `routes` y cuáles. */
  private warnDeprecations(): void {
    if (this.deprecations.size === 0) return
    this.log.warn(
      `${this.sourceId}: ${this.deprecations.size} lugar(es) con la forma vieja routes — las salidas van en exits y la pipeline las reclama en outcomes: ${[...this.deprecations].join('; ')}`,
    )
  }

  /**
   * Las salidas que el agente ofrece en este paso. Sin `exits` del paso, todas menos las
   * `optional`; con `exits`, sólo ésas (lista blanca), con su `description`/`report` del paso
   * encima de los del agente. Un paso no inventa salidas ni se queda sin ninguna.
   */
  private offeredExits(
    declared: Record<string, ExitRoute>,
    doc: AgentDoc,
    step: AgentVariant['exits'],
    context: StepBuildContext,
    path: string,
  ): Record<string, ExitRoute> {
    const names = Object.keys(declared)
    if (!step) {
      const offered = names.filter((name) => !doc.exits?.[name]?.optional)
      if (names.length > 0 && offered.length === 0) {
        throw new Error(
          `${path}: todas sus salidas son optional — un paso tiene que nombrar en exits las que ofrece`,
        )
      }
      return Object.fromEntries(offered.map((name) => [name, declared[name] as ExitRoute]))
    }
    const wanted = Object.keys(step)
    if (wanted.length === 0) {
      throw new Error(`${path}: exits del paso vacío — el agente tiene que poder salir por algo`)
    }
    const unknown = wanted.filter((name) => !names.includes(name))
    if (unknown.length > 0) {
      throw new Error(
        `${path}: exits del paso nombra ${unknown.join(', ')}, que el agente no declara — declara: ${names.join(', ') || 'ninguna'}`,
      )
    }
    // En el orden del agente: el que ve el modelo en sus `submit_*`.
    return Object.fromEntries(
      names.flatMap((name) => {
        const own = step[name]
        if (!own) return []
        const report = own.report
        return [
          [
            name,
            {
              ...declared[name],
              ...(own.description !== undefined ? { when: own.description } : {}),
              ...(report !== undefined
                ? {
                    report:
                      report === null
                        ? null
                        : context.step(report, `${path}: exits.${name}.report (del paso)`),
                  }
                : {}),
            },
          ],
        ]
      }),
    )
  }

  /** Anota (para el aviso de la carga) lo que en v3 ya tiene otra forma: un override que sólo cambia el `to` es un
   *  `outcomes.<agente>.<salida>`. Un `null` sigue eliminando la salida (en v3 no existe: una
   *  salida que no lleva a nada es `outcomes… : end`, y el modelo la sigue viendo). */
  private warnOldRoutes(doc: PipelineDoc, path: string): void {
    for (const [agentId, override] of Object.entries(doc.routes ?? {})) {
      for (const [exit, route] of Object.entries(override.routes ?? {})) {
        const at = `${path}: routes.${agentId}.routes.${exit}`
        if (route === null) {
          this.deprecations.add(`${at}: null (en v3, outcomes.${agentId}.${exit}: end)`)
        } else if (
          route.to !== undefined &&
          route.when === undefined &&
          route.report === undefined
        ) {
          this.deprecations.add(`${at} (en v3, outcomes.${agentId}.${exit})`)
        }
      }
    }
  }

  private pipeline({ path, doc: raw }: Located<PipelineDoc>): Pipeline {
    // Un `do` ausente es `[]` (el schema lo pone; un datasource que no pasa por él, también).
    const doc = withEmitDefaults({ ...raw, do: raw.do ?? [] })
    const local = new Map<string, Runnable>()
    const context = this.context(path, local, undefined, doc.on)
    this.warnOldRoutes(doc, path)
    const steps = doc.do.map((node, i) => {
      const step = context.step(node, `${path}: do[${i}]`)
      // Las alternativas de un `choose` también se pueden reusar por `ref` (como cuando eran
      // pasos sueltos de una pipeline `firstMatch`).
      for (const inner of [step, ...(step.alternatives ?? [])]) {
        if (inner.id) local.set(inner.id, inner)
      }
      return step
    })
    const { policy, where } = this.policyOf(doc, path)
    if (steps.length === 0 && policy.ifRunning !== 'interrupt') {
      throw new Error(
        `${path}: do: una pipeline sin pasos sólo sirve para interrumpir al agente que corre (ifRunning: interrupt)`,
      )
    }
    const routes: Record<string, ExitRoutes> = Object.fromEntries(
      Object.entries(doc.routes ?? {}).map(([agentId, override]) => [
        agentId,
        {
          routes: this.exitRoutes(override.routes, context, `${path}: routes.${agentId}.routes`),
          ...this.defaults(override, context, `${path}: routes.${agentId}`),
        },
      ]),
    )
    this.outcomes(doc, steps, routes, context, path)
    return located(
      path,
      () =>
        new Pipeline({
          id: doc.id,
          on: doc.on,
          scope: doc.scope,
          enabled: doc.enabled,
          position: doc.position,
          exclusive: policy.exclusive,
          firstMatch: doc.firstMatch,
          ifRunning: policy.ifRunning,
          ...(policy.interruptOn
            ? {
                interruptOn: policy.interruptOn.map((filter, i) => ({
                  on: filter.on,
                  ...(filter.reason ? { reason: filter.reason } : {}),
                  when: this.conditions(
                    filter.on,
                    filter.when,
                    `${where('interruptOn')}[${i}].when`,
                  ),
                })),
              }
            : {}),
          ...(policy.interruptReason ? { interruptReason: policy.interruptReason } : {}),
          ifPaused: policy.ifPaused,
          ...(policy.ifInjected ? { ifInjected: policy.ifInjected } : {}),
          ...(policy.ifQueued !== undefined
            ? { ifQueued: this.ifQueued(policy.ifQueued, where('ifQueued')) }
            : {}),
          ...(policy.supersedes
            ? { supersedes: this.supersedes(policy.supersedes, where('supersedes')) }
            : {}),
          ...(policy.maxRuns
            ? {
                maxRuns: Array.isArray(policy.maxRuns)
                  ? policy.maxRuns.map((node, i) =>
                      this.maxRuns(node, context, `${where('maxRuns')}[${i}]`),
                    )
                  : this.maxRuns(policy.maxRuns, context, where('maxRuns')),
              }
            : {}),
          when: this.conditions(doc.on, doc.when, `${path}: when`),
          ...located(`${path}: whenText`, () => this.whenText(doc.whenText, doc.on)),
          do: steps,
          routes,
          ...this.defaults(doc, context, path),
        }),
    )
  }

  /**
   * `outcomes.<agente>.<salida>` (o `<salida>`, si un solo paso del `do` la declara) se suma a
   * `routes` como el override `routes.<agente>.routes.<salida>.to` de siempre: misma ejecución,
   * mismo orden, misma validación del grafo. Una salida en los dos es error: tendría dos destinos.
   */
  private outcomes(
    doc: PipelineDoc,
    steps: Runnable[],
    routes: Record<string, ExitRoutes>,
    context: StepBuildContext,
    path: string,
  ): void {
    const declaring = steps
      .flatMap(withMembers)
      .filter((step) => step.id !== undefined && step.exitRoutes !== undefined)
    for (const [key, to] of Object.entries(doc.outcomes ?? {})) {
      const where = `${path}: outcomes.${key}`
      const { stepId, exit } = outcomeOf(key, declaring, where)
      if (doc.routes?.[stepId]?.routes?.[exit] !== undefined) {
        throw new Error(
          `${where}: la salida "${exit}" de "${stepId}" ya está en routes.${stepId}.routes.${exit} — va en uno de los dos`,
        )
      }
      const current = routes[stepId] ?? {}
      routes[stepId] = {
        ...current,
        routes: { ...current.routes, [exit]: { to: context.routeTo(to, where) as RouteTo } },
      }
    }
  }

  /**
   * La política efectiva de una pipeline: la que nombra (o trae inline) en `policy`, con lo que la
   * pipeline declara suelto encima, campo por campo. `where(field)` dice de dónde salió un campo
   * para los errores: de la pipeline, o de la política de la fuente.
   */
  private policyOf(
    doc: PipelineDoc,
    path: string,
  ): { policy: PolicyNode; where: (field: keyof PolicyNode) => string } {
    const own: PolicyNode = {
      ...(doc.exclusive !== undefined ? { exclusive: doc.exclusive } : {}),
      ...(doc.ifRunning !== undefined ? { ifRunning: doc.ifRunning } : {}),
      ...(doc.interruptOn !== undefined ? { interruptOn: doc.interruptOn } : {}),
      ...(doc.interruptReason !== undefined ? { interruptReason: doc.interruptReason } : {}),
      ...(doc.ifPaused !== undefined ? { ifPaused: doc.ifPaused } : {}),
      ...(doc.ifInjected !== undefined ? { ifInjected: doc.ifInjected } : {}),
      ...(doc.ifQueued !== undefined ? { ifQueued: doc.ifQueued } : {}),
      ...(doc.supersedes !== undefined ? { supersedes: doc.supersedes } : {}),
      ...(doc.maxRuns !== undefined ? { maxRuns: doc.maxRuns } : {}),
    }
    if (doc.policy === undefined) return { policy: own, where: (field) => `${path}: ${field}` }
    const id = typeof doc.policy === 'string' ? doc.policy : undefined
    const base = id === undefined ? (doc.policy as PolicyNode) : this.policies[id]
    if (!base) {
      const declared = Object.keys(this.policies)
      throw new Error(
        `${path}: policy "${id}" no está en las políticas de la fuente${declared.length > 0 ? ` — hay: ${declared.join(', ')}` : ' (no declara ninguna)'}`,
      )
    }
    const { description: _, ...fields } = base
    return {
      policy: { ...fields, ...own },
      where: (field) =>
        field in own || id === undefined
          ? `${path}: ${field in own ? field : `policy.${field}`}`
          : `${this.policyPaths.get(id) ?? this.sourcePath}: policies.${id}.${field}`,
    }
  }

  /** Las políticas con nombre de `source` y de sus archivos; un id repetido tira, diciendo dónde. */
  private namedPolicies(docs: SourceDocs): NonNullable<SourceDoc['policies']> {
    const policies: NonNullable<SourceDoc['policies']> = {}
    const sources = [
      { path: docs.source.path, policies: docs.source.doc.policies ?? {} },
      ...(docs.policies ?? []).map(({ path, doc }) => ({ path, policies: doc.policies })),
    ]
    for (const { path, policies: own } of sources) {
      for (const [id, policy] of Object.entries(own)) {
        const previous = this.policyPaths.get(id)
        if (previous !== undefined) {
          throw new Error(`${path}: la política "${id}" ya está definida en ${previous}`)
        }
        this.policyPaths.set(id, path)
        policies[id] = policy
      }
    }
    return policies
  }

  /** `ifQueued`: un modo, o reglas cuyos filtros se arman como los de `interruptOn`. */
  private ifQueued(
    node: NonNullable<PolicyNode['ifQueued']>,
    path: string,
  ): IfQueued | IfQueuedRule[] {
    if (!Array.isArray(node)) return node
    return node.map((rule, i) => ({
      on: rule.on,
      when: this.conditions(rule.on, rule.when, `${path}[${i}].when`),
      mode: rule.mode,
    }))
  }

  /** `supersedes`: ids de pipeline, o filtros armados como los de `interruptOn`. */
  private supersedes(
    node: NonNullable<PolicyNode['supersedes']>,
    path: string,
  ): (string | EventFilterProps)[] {
    return node.map((rule, i) =>
      typeof rule === 'string'
        ? rule
        : { on: rule.on, when: this.conditions(rule.on, rule.when, `${path}[${i}].when`) },
    )
  }

  /** El `maxRuns` de una pipeline: sus filtros como los de `interruptOn`, y `onExhausted` armado
   *  como cualquier paso. */
  private maxRuns(
    node: Exclude<NonNullable<PipelineDoc['maxRuns']>, unknown[]>,
    context: StepBuildContext,
    path: string,
  ): MaxRunsProps {
    const filters = (nodes: typeof node.counts, name: string) =>
      (nodes ?? []).map((filter, i) => ({
        on: filter.on,
        when: this.conditions(filter.on, filter.when, `${path}.${name}[${i}].when`),
      }))
    return {
      max: node.max,
      ...(node.counter !== undefined ? { counter: node.counter } : {}),
      counts: filters(node.counts, 'counts'),
      resetOn: filters(node.resetOn, 'resetOn'),
      ...(node.window !== undefined ? { windowMs: durationMs(node.window) } : {}),
      onExhausted: (node.onExhausted ?? []).map((step, i) =>
        context.step(step, `${path}.onExhausted[${i}]`),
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
      whenText: (node) => located(`${where}: whenText`, () => this.whenText(node, on)),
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
    const step = this.steps.create(raw, context)
    // `steps.error` es lo que ve un `onError` (`StepError`): un paso con ese id lo pisaría.
    if (step.id === ERROR_STEP) {
      throw new Error(
        `${where}: "${ERROR_STEP}" es un id reservado (el onError lee steps.${ERROR_STEP}): usá otro`,
      )
    }
    return step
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

  /** Lo que miran unas filas: `field` y `valueFrom` de cada una, abriendo grupos y `not`. */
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
  /**
   * Las actions del agente más una tool por subagente (`agents:`), que arma la app
   * (`catalogs.subagents`). Del referido salen el prompt y las salidas; lo que puede hacer, del
   * padre: sus actions y sus MCP (en su variante de lectura), menos lo que saquen `withoutActions`
   * y `mcp`. Al cargar se valida lo que el YAML puede decir mal: que el referido exista, no sea él
   * mismo ni declare subagentes (profundidad 1), que no haya dos entradas al mismo agente, y que
   * `withoutActions` y `mcp` nombren cosas del padre.
   */
  private withSubagents(
    doc: AgentDoc,
    actions: Array<Action | AllowedAction> | undefined,
    path: string,
  ): Array<Action | AllowedAction> | undefined {
    const entries = Object.entries(doc.agents ?? {})
    if (entries.length === 0) return actions
    const where = (name: string) => `${path}: agents.${name}`
    const provide = this.catalogs.subagents
    if (!provide) throw new Error(`${path}: agents: esta app no corre subagentes`)
    const own = (actions ?? []).map((entry) =>
      entry instanceof AllowedAction ? entry.action.id : entry.id,
    )
    const parentMcp = (doc.mcpServers ?? []).map((ref) => (typeof ref === 'string' ? ref : ref.id))
    const seen = new Map<string, string>()
    const tools = entries.map(([name, node]) => {
      if (!SubagentName.safeParse(name).success) {
        throw new Error(
          `${where(name)}: el nombre de un subagente es el de su tool: minúsculas, números y _ (p.ej. draft_prd)`,
        )
      }
      if (node.from) throw new Error(`${where(name)}: from: claude todavía no (fase 2)`)
      if (!node.ref) throw new Error(`${where(name)}: falta ref (el agente en el que delega)`)
      const { builder, id: refId } = this.subagentSource(node.ref, where(name))
      const ref = builder === this ? refId : `${builder.sourceId}/${refId}`
      if (builder === this && refId === doc.id) {
        throw new Error(`${where(name)}: un agente no es subagente de sí mismo`)
      }
      const target = builder.agentDocs.get(refId)
      if (!target) {
        const inSource = builder === this ? 'en agents/' : `en la fuente "${builder.sourceId}"`
        throw new Error(
          `${where(name)}: no hay un agente "${refId}" ${inSource} — hay: ${[...builder.agentDocs.keys()].join(', ') || 'ninguno'}`,
        )
      }
      if (target.doc.agents && Object.keys(target.doc.agents).length > 0) {
        throw new Error(
          `${where(name)}: "${ref}" declara sus propios subagentes: un subagente no delega (profundidad 1)`,
        )
      }
      const key = `${builder.sourceId}/${refId}`
      const twice = seen.get(key)
      if (twice) {
        throw new Error(`${where(name)}: "${ref}" ya es el subagente "${twice}": uno por agente`)
      }
      seen.set(key, name)
      if (own.includes(name)) {
        throw new Error(`${where(name)}: "${name}" ya es una action del agente: elegí otro nombre`)
      }
      return provide({
        sourceId: this.sourceId,
        parent: {
          id: doc.id,
          providers: doc.providers
            ? doc.providers.map((choice) => ({
                id: choice.id,
                ...(choice.config ? { config: choice.config } : {}),
              }))
            : doc.provider
              ? [
                  {
                    id: doc.provider,
                    ...(doc.providerConfig ? { config: doc.providerConfig } : {}),
                  },
                ]
              : [],
          actions: this.inherited(actions ?? [], node.withoutActions ?? [], where(name)),
        },
        writes: this.subagentWrites(doc.id, actions ?? [], node.allowWrite ?? [], where(name)),
        name,
        description: node.description,
        // Armado en SU fuente: su prompt, sus salidas y sus system prompts resuelven allá.
        agent: builder.agent(refId, {
          ...(node.brief !== undefined ? { brief: node.brief } : {}),
          ...(node.exits ? { exits: node.exits } : {}),
        }),
        mcpServers: this.subagentMcp(parentMcp, node.mcp ?? {}, where(name)),
        ...(node.maxConcurrent !== undefined ? { maxConcurrent: node.maxConcurrent } : {}),
        ...(node.timeoutMinutes !== undefined ? { timeoutMinutes: node.timeoutMinutes } : {}),
        ...(node.maxToolRounds !== undefined ? { maxToolRounds: node.maxToolRounds } : {}),
        where: where(name),
      })
    })
    return [...(actions ?? []), ...tools]
  }

  /**
   * Dónde vive el agente de un `ref`: `<agente>` es de esta fuente; `<fuente>/<agente>`, de otra de
   * la app (`catalogs.sources`), con su id tal como lo monta la app (el de `sources.projects`, o el
   * de la global). Un `ref` que es el id entero de un agente de esta fuente sigue siendo de ésta.
   * La otra fuente se lee recién acá, y sólo sus agentes: no importa en qué orden la app arma las
   * suyas, y no hay ciclos (el referido no delega: profundidad 1).
   */
  private subagentSource(ref: string, where: string): { builder: SourceBuilder; id: string } {
    const slash = ref.lastIndexOf('/')
    if (slash < 0 || this.agentDocs.has(ref)) return { builder: this, id: ref }
    const sourceId = ref.slice(0, slash)
    const id = ref.slice(slash + 1)
    if (!sourceId || !id) {
      throw new Error(`${where}: ref "${ref}": es <agente> o <fuente>/<agente>`)
    }
    if (sourceId === this.sourceId) return { builder: this, id }
    const cached = this.foreign.get(sourceId)
    if (cached) return { builder: cached, id }
    const sources = this.catalogs.sources
    const source = sources?.get(sourceId)
    if (!source) {
      const known = sources?.ids().filter((other) => other !== this.sourceId) ?? []
      throw new Error(
        `${where}: ref "${ref}": la fuente "${sourceId}" no existe — hay: ${known.join(', ') || 'ninguna otra'}`,
      )
    }
    const builder = new SourceBuilder(this.catalogs)
    try {
      builder.load(source.read(), true)
    } catch (error) {
      throw new Error(
        `${where}: ref "${ref}": la fuente "${sourceId}" no carga — ${(error as Error).message}`,
      )
    }
    this.foreign.set(sourceId, builder)
    this.usedSources.add(sourceId)
    return { builder, id }
  }

  /** Las actions del padre que un subagente puede heredar: todas menos `withoutActions`, que
   *  tiene que nombrar actions del padre. */
  private inherited(
    actions: Array<Action | AllowedAction>,
    without: string[],
    where: string,
  ): Array<Action | AllowedAction> {
    const idOf = (entry: Action | AllowedAction) =>
      entry instanceof AllowedAction ? entry.action.id : entry.id
    const ids = new Set(actions.map(idOf))
    const unknown = without.filter((id) => !ids.has(id))
    if (unknown.length > 0) {
      throw new Error(
        `${where}: withoutActions nombra ${unknown.join(', ')}, que el agente que lo llama no tiene`,
      )
    }
    return actions.filter((entry) => !without.includes(idOf(entry)))
  }

  /** Las tools de disco del padre con las que un subagente escribe (`allowWrite`): sólo
   *  `fs_write` y `fs_edit`, que el padre tenga, y nunca en un padre conversacional. */
  private subagentWrites(
    parentId: string,
    actions: Array<Action | AllowedAction>,
    allow: string[],
    where: string,
  ): Array<Action | AllowedAction> {
    if (allow.length === 0) return []
    if (allow.includes('bash_run')) {
      throw new Error(
        `${where}: allowWrite: bash_run todavía no: necesita contener los procesos que deje (un sandbox que mate el árbol entero), y va en otro cambio. Por ahora, fs_write y fs_edit`,
      )
    }
    const notDisk = allow.filter((id) => !SUBAGENT_WRITES.has(id))
    if (notDisk.length > 0) {
      throw new Error(
        `${where}: allowWrite: ${notDisk.join(', ')} no es una tool de disco (${[...SUBAGENT_WRITES].join(', ')}): publicar, comentar o mover lo hace el agente que lo llama`,
      )
    }
    const conversational = this.conversational.get(parentId)
    if (conversational) {
      throw new Error(
        `${where}: allowWrite: "${parentId}" recibe pedidos de personas (${conversational.join('; ')}): sus subagentes sólo leen`,
      )
    }
    const idOf = (entry: Action | AllowedAction) =>
      entry instanceof AllowedAction ? entry.action.id : entry.id
    const missing = allow.filter((id) => !actions.some((entry) => idOf(entry) === id))
    if (missing.length > 0) {
      throw new Error(
        `${where}: allowWrite: ${missing.join(', ')}, que el agente que lo llama no tiene`,
      )
    }
    return actions.filter((entry) => allow.includes(idOf(entry)))
  }

  /** Los MCP de un subagente: los del padre, cada uno en su variante de lectura del catálogo
   *  (`readOnlyMcp`), menos los que `mcp` saca. Uno sin variante de lectura no llega. */
  private subagentMcp(
    parentMcp: string[],
    without: Record<string, false>,
    where: string,
  ): McpServerRef[] {
    const unknown = Object.keys(without).filter((id) => !parentMcp.includes(id))
    if (unknown.length > 0) {
      throw new Error(`${where}: mcp: el agente que lo llama no declara ${unknown.join(', ')}`)
    }
    const servers = parentMcp.flatMap((id) => {
      if (without[id] === false) return []
      const readId = this.catalogs.readOnlyMcp?.(id)
      if (!readId) {
        this.log.info(
          `${where}: el MCP "${id}" no tiene variante de lectura: el subagente no lo hereda`,
        )
        return []
      }
      const server = this.catalogs.mcpServers?.[readId]
      if (!server) {
        this.log.warn(
          `${where}: el MCP "${readId}" no está en el catálogo — el subagente corre sin él`,
        )
        return []
      }
      return [server]
    })
    return [...new Map(servers.map((server) => [server.id, server])).values()]
  }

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

  /** Lo del proyecto (`source.yaml` / `project.yaml`): su `onError` y su `onInterrupt`, que
   *  atienden lo que nadie de la pipeline atiende. El reporte de cierre no es del proyecto. */
  private projectDefaults(
    node: DefaultsNode,
    context: StepBuildContext,
    where: string,
  ): ProjectDefaults {
    if (node.report !== undefined) {
      throw new Error(
        `${where}: report ya no va en el proyecto — el reporte de cierre es del agente (su report) o de la pipeline`,
      )
    }
    return this.defaults(node, context, where)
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
   * con un aviso: el gate corre sin él. Con `on`, sus `fields` se validan contra el catálogo.
   */
  private whenText(
    node: WhenTextNode | undefined,
    on?: readonly string[],
  ): { whenText?: WhenText } {
    if (node === undefined) return {}
    if (typeof node === 'string') return { whenText: { text: node } }
    // Los `fields` se validan como los de un `when`: contra el `on` de quien lo usa, si tiene.
    if (on && node.fields) this.checkFields(on, node.fields, 'fields')
    const systemPrompts = (node.systemPrompts ?? []).flatMap((ref) => {
      if (typeof ref !== 'string') return [ref.text]
      const text = this.systemPrompt(ref, 'el whenText')
      return text === undefined ? [] : [text]
    })
    return {
      whenText: {
        text: node.text,
        ...(systemPrompts.length > 0 ? { systemPrompts } : {}),
        ...(node.fields ? { fields: node.fields } : {}),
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

/** Las salidas que declara un paso: su vocabulario, o la implícita `done` si no declara ninguna. */
function exitsOf(step: Runnable): string[] {
  const declared = Object.keys(step.exitRoutes?.routes ?? {})
  return declared.length > 0 ? declared : [DONE_EXIT]
}

/** A qué paso y salida apunta una clave de `outcomes`: `<paso>.<salida>`, o `<salida>` si la
 *  declara un solo paso. Un paso que no está, una salida que no declara, o una ambigua no cargan. */
function outcomeOf(
  key: string,
  declaring: Runnable[],
  where: string,
): { stepId: string; exit: string } {
  const ids = () => declaring.map((step) => step.id).join(', ') || 'ninguno'
  const dot = key.lastIndexOf('.')
  if (dot > 0) {
    const stepId = key.slice(0, dot)
    const exit = key.slice(dot + 1)
    const step = declaring.find((candidate) => candidate.id === stepId)
    if (!step) {
      throw new Error(`${where}: no hay un paso "${stepId}" con salidas en el do — hay: ${ids()}`)
    }
    if (!exitsOf(step).includes(exit)) {
      throw new Error(
        `${where}: "${stepId}" no declara la salida "${exit}" — declara: ${exitsOf(step).join(', ')}`,
      )
    }
    return { stepId, exit }
  }
  const owners = declaring.filter((step) => exitsOf(step).includes(key))
  if (owners.length === 0) {
    throw new Error(`${where}: ningún paso del do declara la salida "${key}" — hay: ${ids()}`)
  }
  if (owners.length > 1) {
    throw new Error(
      `${where}: la salida "${key}" la declaran ${owners.map((step) => step.id).join(' y ')} — nombrala como <paso>.${key}`,
    )
  }
  return { stepId: (owners[0] as Runnable).id as string, exit: key }
}

/**
 * La pipeline con sus `emitDefaults` puestos en cada `emit` que no los dice, en cualquier nivel (el
 * `do`, los destinos de `outcomes`/`routes`, `onError`, `onExhausted`). `guard: true` sólo va a un
 * `emit` con `when`: sin él no hay nada que revalidar.
 */
function withEmitDefaults(doc: PipelineDoc): PipelineDoc {
  const defaults = doc.emitDefaults
  if (!defaults) return doc
  const apply = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(apply)
    if (node === null || typeof node !== 'object') return node
    const record = Object.fromEntries(
      Object.entries(node as Record<string, unknown>).map(([key, value]) => [key, apply(value)]),
    )
    if (typeof record.emit !== 'string') return record
    const { guard, ...rest } = defaults
    return {
      ...rest,
      ...(guard && record.when !== undefined ? { guard } : {}),
      ...record,
    }
  }
  const { emitDefaults: _, ...pipeline } = doc
  return apply(pipeline) as PipelineDoc
}

/** Lo único con lo que un subagente puede escribir (`agents.<n>.allowWrite`): disco. */
const SUBAGENT_WRITES: ReadonlySet<string> = new Set(['fs_write', 'fs_edit'])
