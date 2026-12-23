import { createHash, randomUUID, timingSafeEqual } from 'node:crypto'
import { Condition, type ProviderRegistry } from '@ia-flow/agent-engine'
import { createLogger } from '@ia-flow/telemetry'
import { z } from 'zod'
import { type HostIdentity, normalizeLogin } from './HostIdentity.js'
import { type McpProxyLimits, type McpProxyPolicy, RunMcpProxy } from './McpProxy.js'
import {
  type AcceptRow,
  ConversationPost,
  HostAvailability,
  HostStats,
  type HostTask,
  type InboxResponse,
  McpTokenRequest,
  type McpTokenResponse,
  PollRequest,
  type PollResponse,
  PROTOCOL_PREFIX,
  RunResult,
  SubscribeRequest,
  type SubscribeResponse,
  TextPost,
  ToolCall,
} from './protocol.js'
import { providerId } from './providerId.js'
import { RemoteProvider } from './RemoteProvider.js'
import type { RemoteRun } from './RemoteRun.js'

export interface RemoteHubOptions {
  /** Donde aparecen los hosts suscritos, como `remote:<name>`. */
  registry: ProviderRegistry
  /** El bearer que presentan los hosts. Sin él, la API de hosts responde 503: nunca queda abierta
   *  por olvido. Las rutas de una corrida no lo usan: su token va en el path. */
  token: string | undefined
  /** Hosts que se presentan con su propio token de GitHub (`Authorization: GitHub <token>`): su
   *  nombre queda amarrado a su login (`identityNamePrefix` + login). Convive con `token`. */
  identity?: HostIdentity
  /** Obligatorio con `identity`, y no vacío: los hosts de personas se llaman `<prefijo><login>`, en
   *  un espacio de nombres aparte de los del token compartido (un login `ci` no puede ser el host
   *  `ci` del deploy). */
  identityNamePrefix?: string
  /** Lo que el runner exige de cada MCP por el proxy de los hosts con identidad (`readOnly`,
   *  `allowTools`), por id. */
  mcpPolicy?: (id: string) => McpProxyPolicy | undefined
  /** Topes del proxy de MCP por corrida. */
  mcpLimits?: McpProxyLimits
  /** Con qué le pega el proxy a los MCP. Default: `fetch`. */
  mcpFetch?: typeof fetch
  /** Cuánto sin pedir tareas hasta dar un host por ido. Default: 45 s. */
  leaseMs?: number
  /** Cuánto espera un poll sin novedades antes de volver vacío. Default: 20 s. */
  longPollMs?: number
  /** Cada cuánto se barren los hosts vencidos. Default: 5 s; `0`, sólo `sweep()` (tests). */
  sweepIntervalMs?: number
  now?: () => number
  /** Lo que un host exporta con el SDK estándar (OTLP/HTTP JSON, ya parseado), para que el runner
   *  lo guarde y lo reexporte como suyo. Sin esto, esas rutas responden 404. */
  onTelemetry?: (signal: TelemetrySignal, payload: unknown) => void | Promise<void>
  /** Exports de telemetría por minuto que acepta de cada dueño. Default: 120. */
  telemetryPerMinute?: number
}

export type TelemetrySignal = 'traces' | 'logs'

/** Un host suscrito, como lo ve el runner. */
export interface HostInfo {
  name: string
  provider: string
  maxConcurrent: number
  running: number
  accepts: AcceptRow[]
  lastSeen: string
  /** Quién lo suscribió: el token compartido, o el login de GitHub al que está amarrado. */
  owner: string
  /** Lo último que mandó de sus recursos (`POST /stats`), tal cual, y cuándo. */
  stats?: HostStats
  statsAt?: string
  /** Si acepta trabajo nuevo, de sus stats (`availability`). Sin esto, acepta. */
  availability?: HostAvailability
}

/** Cómo terminó la espera de una corrida remota. */
export type RemoteRunEnd =
  | { kind: 'result'; result: RunResult }
  | { kind: 'lost'; reason: string }
  | { kind: 'timeout'; minutes: number }

const DEFAULT_LEASE_MS = 45_000
const DEFAULT_LONG_POLL_MS = 20_000
const DEFAULT_SWEEP_MS = 5_000
const MAX_BODY = 5 * 1024 * 1024

/** Una corrida entregada a un host y esperada acá. */
class RemoteRunState {
  readonly ended: Promise<RemoteRunEnd>
  private finish!: (end: RemoteRunEnd) => void
  /** Polls del host que ya la vieron entregada: si la deja de listar como en curso sin
   *  devolver su resultado, se perdió. */
  polls = 0
  delivered = false
  /** El host ya devolvió el resultado: sabe que terminó, no hace falta avisarle. */
  settled = false
  /** El proxy de MCP de la corrida (sólo en un host con identidad), con sus streams abiertos. */
  proxy: RunMcpProxy | undefined
  /** Ya terminó: su token y su proxy no sirven más. */
  released = false
  /** La sesión del host cuando se le entregó: el proxy la sigue aceptando aunque el host se vuelva
   *  a suscribir (y su sesión cambie) mientras la corrida vive. */
  readonly session: string

  constructor(
    readonly task: HostTask,
    readonly run: RemoteRun,
    /** A quién se le entregó: sólo él puede usar el proxy de MCP de la corrida. */
    readonly host: HostState,
  ) {
    this.session = host.session
    this.ended = new Promise((resolve) => {
      this.finish = resolve
    })
    void run.result.then((result) => {
      this.settled = true
      this.end({ kind: 'result', result })
    })
  }

  end(end: RemoteRunEnd): void {
    this.finish(end)
  }
}

/** Quién se presenta ante la API de hosts: el token compartido, o una persona de GitHub. */
type Owner = 'token' | `github:${string}`

class HostState {
  session = randomUUID()
  lastSeen: number
  queue: HostTask[] = []
  closed: string[] = []
  readonly runs = new Map<string, RemoteRunState>()
  private waiter: (() => void) | undefined
  conditions: Condition[] = []
  stats: HostStats | undefined
  statsAt: number | undefined
  availability: HostAvailability | undefined

  constructor(
    public subscription: SubscribeRequest,
    now: number,
    readonly owner: Owner,
  ) {
    this.lastSeen = now
    this.accept(subscription)
  }

  get name(): string {
    return this.subscription.name
  }

  accept(subscription: SubscribeRequest): void {
    this.subscription = subscription
    this.conditions = Condition.fromRows(subscription.accepts)
  }

  /** Despierta al poll que espera. */
  wake(): void {
    const waiter = this.waiter
    this.waiter = undefined
    waiter?.()
  }

  /** Hasta que haya algo para el host, o pasen `ms`. */
  wait(ms: number): Promise<void> {
    if (this.queue.length > 0 || this.closed.length > 0) return Promise.resolve()
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.waiter = undefined
        resolve()
      }, ms)
      timer.unref?.()
      this.waiter = () => {
        clearTimeout(timer)
        resolve()
      }
    })
  }
}

/**
 * Del lado del runner, los hosts remotos: se suscriben (`remote:<name>` aparece en el registry de
 * providers), piden tareas por long-poll, y cada corrida que toman se espera acá (`RemoteRun`):
 * el host llama las tools del engine, lee la bandeja, guarda la conversación y devuelve el
 * resultado por las rutas de la corrida, montadas en la API pública del runner. Un host que deja
 * de pedir tareas más de `leaseMs` se da por ido: sale del registry y sus corridas terminan como
 * perdidas (el engine las retoma como cualquier corrida cortada).
 *
 * Es un handler de `fetch`: el servidor del runner le pasa lo que empieza con `/v1/hosts` o
 * `/v1/runs`, y devuelve `undefined` para lo que no es suyo.
 */
export class RemoteHub {
  readonly log = createLogger('provider-remote')
  private readonly hosts = new Map<string, HostState>()
  /** Por el hash del token de corrida: buscar por el token mismo filtraría por tiempo cuánto de
   *  él coincide con uno vigente. */
  private readonly runs = new Map<string, RemoteRunState>()
  private readonly now: () => number
  private readonly timer: ReturnType<typeof setInterval> | undefined

  /** Exports de telemetría de cada dueño en el minuto en curso. */
  private readonly telemetryWindow = new Map<string, { start: number; count: number }>()

  constructor(private readonly options: RemoteHubOptions) {
    if (options.identity && !options.identityNamePrefix) {
      throw new Error(
        'hosts con identidad de GitHub necesitan un identityNamePrefix no vacío: si no, un login ' +
          'podría tomar el nombre de un host del token compartido',
      )
    }
    // Un agente que nombra `remote:<name>` espera a que su host se suscriba (el runner recién
    // arrancado retoma lo pausado antes de que vuelvan los hosts), en vez de fallar. Sin token
    // ningún host se puede suscribir: ahí no hay nada que esperar, y falla como siempre.
    if (options.token || options.identity) options.registry.expectDynamic(providerId(''))
    this.now = options.now ?? Date.now
    const every = options.sweepIntervalMs ?? DEFAULT_SWEEP_MS
    if (every > 0) {
      this.timer = setInterval(() => this.sweep(), every)
      this.timer.unref?.()
    }
  }

  get leaseMs(): number {
    return this.options.leaseMs ?? DEFAULT_LEASE_MS
  }

  /** Los hosts suscritos ahora. */
  list(): HostInfo[] {
    return [...this.hosts.values()].map((host) => ({
      name: host.name,
      provider: providerId(host.name),
      maxConcurrent: host.subscription.maxConcurrent,
      running: host.runs.size,
      accepts: host.subscription.accepts,
      lastSeen: new Date(host.lastSeen).toISOString(),
      owner: host.owner,
      ...(host.stats ? { stats: host.stats } : {}),
      ...(host.statsAt !== undefined ? { statsAt: new Date(host.statsAt).toISOString() } : {}),
      ...(host.availability ? { availability: host.availability } : {}),
    }))
  }

  /** @internal lo usa `RemoteProvider`. */
  host(name: string): HostState | undefined {
    return this.hosts.get(name)
  }

  /**
   * @internal Le entrega la corrida al host y la espera: hasta que el host devuelva lo que dio su
   * provider, el host se vaya, o pase `timeoutMinutes`.
   */
  async dispatch(
    name: string,
    task: HostTask,
    remote: RemoteRun,
    timeoutMinutes: number,
    /** El dueño con el que se armó la tarea (de él depende si lleva secretos de MCP o va por el
     *  proxy): si el host que está ahora con ese nombre es de otro —o no se supo de quién era—, no
     *  se le entrega. */
    owner: string | undefined,
  ): Promise<RemoteRunEnd> {
    const host = this.hosts.get(name)
    if (!host) return { kind: 'lost', reason: `el host ${name} no está suscrito` }
    if (owner === undefined || host.owner !== owner) {
      return {
        kind: 'lost',
        reason: `el host ${name} cambió de dueño mientras se armaba la corrida`,
      }
    }
    const run = new RemoteRunState(task, remote, host)
    this.runs.set(runKey(remote.token), run)
    host.runs.set(task.runId, run)
    host.queue.push(task)
    host.wake()
    let timer: ReturnType<typeof setTimeout> | undefined
    const timeout = new Promise<RemoteRunEnd>((resolve) => {
      timer = setTimeout(
        () => resolve({ kind: 'timeout', minutes: timeoutMinutes }),
        timeoutMinutes * 60_000,
      )
      timer.unref?.()
    })
    try {
      return await Promise.race([run.ended, timeout])
    } finally {
      if (timer) clearTimeout(timer)
      this.release(host, run)
    }
  }

  /** Los hosts que no volvieron en `leaseMs`: salen del registry y sus corridas se pierden. */
  sweep(now = this.now()): void {
    for (const host of [...this.hosts.values()]) {
      if (now - host.lastSeen <= this.leaseMs) continue
      this.drop(host, `el host ${host.name} dejó de pedir tareas hace más de ${this.leaseMs} ms`)
    }
  }

  close(): void {
    if (this.timer) clearInterval(this.timer)
    for (const host of [...this.hosts.values()]) this.drop(host, 'el runner se apaga')
  }

  async fetch(req: Request): Promise<Response | undefined> {
    const path = new URL(req.url).pathname
    if (
      !path.startsWith(`${PROTOCOL_PREFIX}/hosts`) &&
      !path.startsWith(`${PROTOCOL_PREFIX}/runs`)
    ) {
      return undefined
    }
    const parts = path.slice(PROTOCOL_PREFIX.length + 1).split('/')
    // El proxy de MCP habla Streamable HTTP (GET para el stream, DELETE para cerrar la sesión).
    const mcp = parts[0] === 'runs' && parts[2] === 'mcp'
    if (req.method !== 'POST' && !mcp) return json(405, { error: 'sólo POST' })
    try {
      if (parts[0] === 'runs') return await this.onRun(parts, req)
      const auth = await this.authorize(req)
      if ('response' in auth) {
        // Una persona que dejó de entrar (revocada, sacada de la org) pierde su host ya, no al
        // vencer el lease: sus corridas terminan `lost` y el engine las reasigna. Sólo si GitHub
        // dijo que ESE login ya no entra: un token basura no saca a nadie, y un 503 (GitHub no
        // responde) tampoco — falla cerrado y, si no vuelve, la saca el lease.
        if (auth.revoked) this.dropSession(parts, auth.revoked)
        return auth.response
      }
      return await this.onHosts(parts, req, auth.owner)
    } catch (error) {
      if (error instanceof BadRequest) return json(400, { error: error.message })
      this.log.error(`api de hosts: ${(error as Error).message}`)
      return json(500, { error: 'error interno' })
    }
  }

  private async onHosts(parts: string[], req: Request, owner: Owner): Promise<Response> {
    const [, session, kind] = parts
    if (session === 'subscribe') return await this.onSubscribe(req, owner)
    if (session === 'telemetry') return await this.onTelemetry(kind, req, owner)
    if (kind === 'poll' && session) return await this.onPoll(session, req, owner)
    if (kind === 'stats' && session) return await this.onStats(session, req, owner)
    return json(404, { error: 'ruta desconocida' })
  }

  /** Un export OTLP/HTTP de un host. Sólo JSON: el exporter `-http` del SDK lo manda así. Una
   *  persona sólo exporta si tiene un host suscrito, con tope por minuto, y lo que manda queda
   *  anotado con quién es (`ia.host.owner`, pisando lo que traiga). Un host del token compartido,
   *  como siempre. */
  private async onTelemetry(
    signal: string | undefined,
    req: Request,
    owner: Owner,
  ): Promise<Response> {
    const handler = this.options.onTelemetry
    if (!handler || (signal !== 'traces' && signal !== 'logs')) {
      return json(404, { error: 'ruta desconocida' })
    }
    if (!(req.headers.get('content-type') ?? '').includes('application/json')) {
      return json(415, { error: 'sólo OTLP/HTTP JSON' })
    }
    if (owner !== 'token' && ![...this.hosts.values()].some((host) => host.owner === owner)) {
      return json(403, { error: 'sin host suscrito no hay telemetría' })
    }
    // Los pods del token compartido quedan como siempre: sin tope ni anotación.
    if (owner === 'token') {
      await handler(signal, await body(req))
      return json(200, {})
    }
    if (!this.withinTelemetryLimit(owner)) return json(429, { error: 'demasiada telemetría' })
    await handler(signal, annotateOwner(signal, await body(req), owner))
    return json(200, {})
  }

  private withinTelemetryLimit(owner: Owner): boolean {
    const now = this.now()
    const window = this.telemetryWindow.get(owner)
    if (!window || now - window.start >= 60_000) {
      this.telemetryWindow.set(owner, { start: now, count: 1 })
      return true
    }
    window.count += 1
    return window.count <= (this.options.telemetryPerMinute ?? 120)
  }

  private async onSubscribe(req: Request, owner: Owner): Promise<Response> {
    const subscription = parse(SubscribeRequest, await body(req))
    // El prefijo es de las personas: con identidades activas, el token compartido no puede tomar
    // un nombre `<prefijo>…` (si no, el login `pod` pisaría al host `dev-pod` cuando se cae).
    const prefix = this.options.identityNamePrefix
    if (
      owner === 'token' &&
      this.options.identity &&
      prefix &&
      subscription.name.startsWith(prefix)
    ) {
      return json(403, { error: `los nombres ${prefix}… son de los hosts con identidad de GitHub` })
    }
    if (owner !== 'token') {
      const expected = `${this.options.identityNamePrefix ?? ''}${owner.slice('github:'.length)}`
      if (subscription.name !== expected) {
        return json(403, { error: `con tu identidad de GitHub el host se llama ${expected}` })
      }
    }
    // De acá al `set` no hay ningún await: dos suscripciones simultáneas con el mismo nombre no
    // pueden ganar las dos.
    const existing = this.hosts.get(subscription.name)
    if (existing && existing.owner !== owner) {
      return json(409, { error: `el host ${subscription.name} ya está suscrito por otro dueño` })
    }
    const host = existing ?? new HostState(subscription, this.now(), owner)
    if (existing) {
      // El mismo host que vuelve (se reinició, se cortó la red): sesión nueva, sus corridas siguen.
      existing.accept(subscription)
      existing.session = randomUUID()
      existing.lastSeen = this.now()
    } else {
      this.hosts.set(host.name, host)
      this.options.registry.register(new RemoteProvider({ hub: this, host: host.name }))
      this.log.info(
        `host ${host.name} suscrito: ${providerId(host.name)}, hasta ${subscription.maxConcurrent} a la vez`,
      )
    }
    const response: SubscribeResponse = {
      session: host.session,
      provider: providerId(host.name),
      leaseMs: this.leaseMs,
    }
    return json(200, response)
  }

  private async onStats(session: string, req: Request, owner: Owner): Promise<Response> {
    const host = this.bySession(session)
    if (!host) return json(404, { error: 'sesión desconocida: volvé a suscribirte' })
    if (host.owner !== owner) return json(403, { error: 'la sesión es de otro dueño' })
    host.stats = parse(HostStats, await body(req))
    host.statsAt = this.now()
    const availability = HostAvailability.safeParse(host.stats.availability)
    const before = host.availability?.accepting
    host.availability = availability.success ? availability.data : undefined
    if (host.availability?.accepting !== before && host.availability) {
      this.log.info(
        host.availability.accepting
          ? `host ${host.name} vuelve a aceptar trabajo`
          : `host ${host.name} en pausa: ${host.availability.reason ?? 'sin motivo'}`,
      )
    }
    return json(200, {})
  }

  private async onPoll(session: string, req: Request, owner: Owner): Promise<Response> {
    const host = this.bySession(session)
    if (!host) return json(404, { error: 'sesión desconocida: volvé a suscribirte' })
    if (host.owner !== owner) return json(403, { error: 'la sesión es de otro dueño' })
    const { running } = parse(PollRequest, await body(req))
    host.lastSeen = this.now()
    this.checkRunning(host, new Set(running))
    await host.wait(this.options.longPollMs ?? DEFAULT_LONG_POLL_MS)
    host.lastSeen = this.now()
    const response: PollResponse = {
      tasks: host.queue.splice(0),
      closed: host.closed.splice(0),
    }
    for (const task of response.tasks) {
      const run = host.runs.get(task.runId)
      if (run) run.delivered = true
    }
    return json(200, response)
  }

  /** Una corrida entregada que el host dejó de listar en curso sin devolver su resultado: se
   *  perdió allá (el host se reinició a mitad de camino). Se le da un poll de gracia por si el
   *  resultado viene en camino. */
  private checkRunning(host: HostState, running: Set<string>): void {
    for (const [runId, run] of host.runs) {
      if (!run.delivered || running.has(runId)) {
        run.polls = 0
        continue
      }
      if (++run.polls > 1) {
        run.end({ kind: 'lost', reason: `el host ${host.name} ya no tiene la corrida ${runId}` })
      }
    }
  }

  /** Las rutas de una corrida: su token en el path es la credencial. */
  private async onRun(parts: string[], req: Request): Promise<Response> {
    const [, token, kind, mcpId] = parts
    const state = token ? this.runs.get(runKey(token)) : undefined
    if (!state) return json(404, { error: 'corrida desconocida' })
    const { run } = state
    switch (kind) {
      case 'mcp':
        return this.onMcp(state, safeDecode(mcpId ?? ''), req)
      case 'tools': {
        const { name, input } = parse(ToolCall, await body(req))
        return json(200, await run.call(name, input))
      }
      case 'inbox': {
        const response: InboxResponse = { messages: await run.inbox() }
        return json(200, response)
      }
      case 'conversation':
        run.saveConversation(parse(ConversationPost, await body(req)).conversation)
        return json(200, {})
      case 'text':
        run.text(parse(TextPost, await body(req)).deltas)
        return json(200, {})
      case 'result':
        run.finish(parse(RunResult, await body(req)))
        return json(200, {})
      case 'mcp-token': {
        const { id, force } = parse(McpTokenRequest, await body(req))
        const token = await run.mcpToken(id, force)
        const response: McpTokenResponse = token ? { token } : {}
        return json(200, response)
      }
      default:
        return json(404, { error: 'ruta desconocida' })
    }
  }

  /**
   * `/mcp/<id>` de una corrida en un host con identidad. Además del token del path, la llamada
   * tiene que venir con la identidad del host al que se le entregó la corrida y que siga suscrito:
   * un token de corrida filtrado no le sirve a nadie más. Cualquier otra cosa es 404, para no decir
   * qué existe.
   */
  private async onMcp(state: RemoteRunState, id: string, req: Request): Promise<Response> {
    const unknown = () => json(404, { error: 'corrida desconocida' })
    // La credencial es la sesión del host que recibió la corrida (sólo él la tiene: vuelve en su
    // suscripción y vive en la memoria de su proceso, no en el ambiente ni en la config del agente),
    // y el host tiene que seguir suscrito con ella. Todo sin await: entre el chequeo y el proxy la
    // corrida no se puede cerrar.
    const given = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '')
    const current = this.hosts.get(state.host.name)
    if (
      !state.run.proxied ||
      state.released ||
      current !== state.host ||
      !(sameSecret(given, state.session) || sameSecret(given, state.host.session))
    ) {
      return unknown()
    }
    const target = state.run.mcpTarget(id)
    if (!target) return unknown()
    state.proxy ??= new RunMcpProxy(this.log, this.options.mcpLimits, this.options.mcpFetch)
    const policy = this.options.mcpPolicy?.(id)
    return state.proxy.handle(req, { id, ...target, ...(policy ? { policy } : {}) })
  }

  private release(host: HostState, state: RemoteRunState): void {
    this.runs.delete(runKey(state.run.token))
    state.released = true
    state.proxy?.close()
    host.runs.delete(state.task.runId)
    // Que no la tome si todavía no la había pedido, y que la corte si la tiene y no terminó.
    host.queue = host.queue.filter((task) => task.runId !== state.task.runId)
    if (state.delivered && !state.settled) {
      host.closed.push(state.task.runId)
      host.wake()
    }
  }

  private drop(host: HostState, reason: string): void {
    this.hosts.delete(host.name)
    this.options.registry.unregister(providerId(host.name))
    for (const run of host.runs.values()) run.end({ kind: 'lost', reason })
    host.wake()
    this.log.warn(`host ${host.name} fuera: ${reason}`)
  }

  private bySession(session: string): HostState | undefined {
    return [...this.hosts.values()].find((candidate) => candidate.session === session)
  }

  /** Un poll/stats rechazado por identidad: esa sesión se cae (si era de una persona). */
  private dropSession(parts: string[], revoked: string): void {
    const session = parts[2] === 'poll' || parts[2] === 'stats' ? parts[1] : undefined
    const host = session ? this.bySession(session) : undefined
    if (host && host.owner === `github:${revoked}`) {
      this.drop(host, `la identidad de ${revoked} ya no entra`)
    }
  }

  /** Quién llama: el token compartido (`Bearer`) o una persona de GitHub (`GitHub <token>`). El
   *  token de GitHub nunca sale de acá: ni en la respuesta ni en el log. */
  private async authorize(
    req: Request,
  ): Promise<{ owner: Owner } | { response: Response; revoked?: string }> {
    const { token, identity } = this.options
    if (!token && !identity) {
      return { response: json(503, { error: 'la API de hosts no tiene token configurado' }) }
    }
    const header = req.headers.get('authorization') ?? ''
    const [scheme = '', given = ''] = header.split(/\s+/, 2)
    if (/^github$/i.test(scheme)) {
      if (!identity) return { response: json(401, { error: 'no autorizado' }) }
      const check = await identity.verify(given)
      if (!check.ok) {
        this.log.warn(`host rechazado (${check.status}): ${check.reason}`)
        const response = json(check.status, { error: check.reason })
        return check.status === 403 && check.login
          ? { response, revoked: normalizeLogin(check.login) }
          : { response }
      }
      return { owner: `github:${normalizeLogin(check.login)}` }
    }
    if (!token) return { response: json(401, { error: 'no autorizado' }) }
    const a = Buffer.from(header.replace(/^Bearer\s+/i, ''))
    const b = Buffer.from(token)
    if (a.length !== b.length || !timingSafeEqual(a, b))
      return { response: json(401, { error: 'no autorizado' }) }
    return { owner: 'token' }
  }
}

class BadRequest extends Error {}

/** Un segmento de la ruta: uno mal codificado (`%zz`) no es ningún id. */
function safeDecode(segment: string): string {
  try {
    return decodeURIComponent(segment)
  } catch {
    return ''
  }
}

function sameSecret(given: string, expected: string): boolean {
  const a = Buffer.from(given)
  const b = Buffer.from(expected)
  return a.length === b.length && timingSafeEqual(a, b)
}

function runKey(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}

/** Un export OTLP con `ia.host.owner` en cada resource: quién lo mandó lo dice el runner, no el
 *  host (lo que traiga con esa clave se pisa). Lo que no tiene la forma OTLP pasa tal cual. */
function annotateOwner(signal: TelemetrySignal, payload: unknown, owner: Owner): unknown {
  const key = signal === 'traces' ? 'resourceSpans' : 'resourceLogs'
  const groups = (payload as Record<string, unknown> | null)?.[key]
  if (!Array.isArray(groups)) return payload
  for (const group of groups as Array<{ resource?: { attributes?: unknown[] } }>) {
    if (!group || typeof group !== 'object') continue
    group.resource ??= {}
    const attrs = Array.isArray(group.resource.attributes) ? group.resource.attributes : []
    group.resource.attributes = [
      ...attrs.filter((attr) => (attr as { key?: unknown })?.key !== 'ia.host.owner'),
      { key: 'ia.host.owner', value: { stringValue: owner } },
    ]
  }
  return payload
}

function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value)
  if (!parsed.success) throw new BadRequest(z.prettifyError(parsed.error))
  return parsed.data
}

async function body(req: Request): Promise<unknown> {
  const text = await req.text()
  if (text.length > MAX_BODY) throw new BadRequest('body demasiado grande')
  if (!text) return {}
  try {
    return JSON.parse(text)
  } catch {
    throw new BadRequest('body no es JSON')
  }
}

function json(status: number, value: unknown): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

export { providerId } from './providerId.js'
