/**
 * El proxy de MCP de una corrida en un host con identidad (`/v1/runs/<run>/mcp/<id>`): el host le
 * habla al MCP por el runner y el runner pone la credencial. Ningún secreto de MCP sale del runner
 * —ni el token ni la URL, que puede llevar uno—: el host sólo nombra el id, y sólo los del agente
 * de esa corrida.
 *
 * Lo que entra del host no pasa al MCP tal cual:
 * - de sus headers, sólo los del protocolo (`HOST_HEADERS`): nada de su `Authorization`, cookies
 *   ni hop-by-hop, y un `mcp-session-id` sólo si el MCP lo emitió en esta misma corrida;
 * - el cuerpo es el JSON-RPC ya parseado y vuelto a serializar, nunca el crudo: lo que se filtra es
 *   exactamente lo que llega. En los niveles que el proxy interpreta (el mensaje y los `params` de
 *   un `tools/call`) sólo valen las claves conocidas, escritas tal cual: cualquier otra se rechaza.
 *   Un servidor que compara claves sin mayúsculas o con plegado Unicode (`encoding/json` de Go:
 *   `paramſ` ≡ `params`, `K` ≡ `k`) no puede encontrar ahí otra clave que la que filtró el proxy;
 * - no sigue redirecciones.
 *
 * Una entrada con `readOnly`/`allowTools` deja pasar sólo los métodos de `POLICY_METHODS` y filtra
 * los `tools/call` (también dentro de un batch); todo falla cerrado. El log lleva id, métodos
 * (saneados), status y duración: nunca headers ni cuerpos.
 */
import type { Logger } from '@ia-flow/telemetry'

/** Lo que el runner exige de las llamadas a un MCP por el proxy. */
export interface McpProxyPolicy {
  /** Sólo tools que el `tools/list` de esta corrida marcó `readOnlyHint`. Sin ese `tools/list` (o si
   *  falló), ninguna. */
  readOnly?: boolean
  /** Sólo estas tools, por nombre. Con `readOnly`, hacen falta las dos cosas. */
  allowTools?: string[]
}

/** El MCP de verdad, como lo tiene el runner. */
export interface McpProxyTarget {
  id: string
  url: string
  /** La credencial del runner; `force`: sin caché (el MCP rechazó la anterior). */
  token: (force: boolean) => Promise<string | undefined>
  policy?: McpProxyPolicy
}

export interface McpProxyLimits {
  /** Default: 5 MB. */
  maxBodyBytes?: number
  /** Hasta que el MCP conteste los headers. Default: 30 s. */
  headersTimeoutMs?: number
  /** Requests y streams abiertos a la vez por corrida. Default: 8. */
  maxStreams?: number
}

/** Del host al MCP sólo pasan estos (más `mcp-session-id`, si es de esta corrida). */
const HOST_HEADERS = ['accept', 'content-type', 'mcp-protocol-version', 'last-event-id']
/** Del MCP al host, lo mismo. */
const UPSTREAM_HEADERS = ['content-type', 'mcp-session-id', 'mcp-protocol-version', 'cache-control']
const METHODS = new Set(['GET', 'POST', 'DELETE'])
/** Con política, los métodos JSON-RPC que pasan: el ciclo de vida, las tools y los listados (que
 *  no leen ni ejecutan nada). Además, toda notificación del cliente (`notifications/*`: initialized,
 *  cancelled, progress, roots/list_changed) y las respuestas del host a pedidos del servidor (roots,
 *  sampling, elicitation): bloquearlas colgaría la sesión, y no ejecutan nada en el servidor. Lo que
 *  lee o ejecuta fuera de las tools (`resources/read`, `prompts/get`, `completion/*`, `tasks/*`, los
 *  métodos que vengan) no pasa. */
const POLICY_METHODS = new Set([
  'initialize',
  'ping',
  'tools/list',
  'tools/call',
  'resources/list',
  'resources/templates/list',
  'prompts/list',
])
/** Las claves de un mensaje JSON-RPC 2.0, y las de los `params` de un `tools/call`. */
const MESSAGE_KEYS = new Set(['jsonrpc', 'id', 'method', 'params', 'result', 'error'])
const TOOL_CALL_PARAMS = new Set(['name', 'arguments', '_meta'])

const DEFAULT_MAX_BODY = 5 * 1024 * 1024
const DEFAULT_HEADERS_TIMEOUT_MS = 30_000
const DEFAULT_MAX_STREAMS = 8

interface JsonRpcMessage {
  id?: unknown
  method?: unknown
  params?: { name?: unknown } & Record<string, unknown>
}

/** Lo que el proxy entendió del cuerpo de un POST. */
interface Parsed {
  /** El cuerpo que se reenvía: el JSON parseado, serializado de nuevo. */
  body: string
  batch: boolean
  messages: JsonRpcMessage[]
}

export class RunMcpProxy {
  private readonly controllers = new Set<AbortController>()
  /** Por MCP: las tools que su `tools/list` marcó `readOnlyHint` en esta corrida. */
  private readonly readOnlyTools = new Map<string, Set<string>>()
  /** Por MCP: los `mcp-session-id` que emitió en esta corrida. Otro no se reenvía. */
  private readonly sessions = new Map<string, Set<string>>()
  private closed = false

  constructor(
    private readonly log: Logger,
    private readonly limits: McpProxyLimits = {},
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  get open(): number {
    return this.controllers.size
  }

  get isClosed(): boolean {
    return this.closed
  }

  /** La corrida terminó: se cortan los streams abiertos y no se abre ninguno más. */
  close(): void {
    this.closed = true
    for (const controller of this.controllers) controller.abort('la corrida terminó')
    this.controllers.clear()
  }

  async handle(req: Request, target: McpProxyTarget): Promise<Response> {
    const started = Date.now()
    if (this.closed) return text(404, 'corrida desconocida')
    if (!METHODS.has(req.method)) return text(405, 'método no soportado')
    // El lugar se toma ANTES de cualquier await: varios requests en paralelo no pasan el tope.
    if (this.controllers.size >= (this.limits.maxStreams ?? DEFAULT_MAX_STREAMS)) {
      return text(429, 'demasiados streams abiertos en esta corrida')
    }
    const controller = new AbortController()
    this.controllers.add(controller)
    let streaming = false
    let methods: string[] = []
    try {
      const request = await this.admit(req, target)
      if (request instanceof Response) return request
      methods = request.methods
      const reply = await this.forward(req, target, request.body, controller)
      // Si la corrida se cerró mientras esperaba al MCP, no se devuelve nada.
      if (this.closed) {
        await reply.body?.cancel().catch(() => {})
        return text(404, 'corrida desconocida')
      }
      this.log.info(
        `mcp ${target.id} ${req.method} ${logMethods(methods)} → ${reply.status} (${Date.now() - started} ms)`,
      )
      const response = await this.relay(reply, target, methods, controller)
      streaming = response.streaming
      return response.response
    } catch (error) {
      const reason = controller.signal.aborted ? 'cortado' : (error as Error).name
      this.log.warn(`mcp ${target.id} ${logMethods(methods)} → 502 (${reason})`)
      return text(502, 'el MCP no respondió')
    } finally {
      if (!streaming) this.controllers.delete(controller)
    }
  }

  /** Lo que se rechaza antes de ir al MCP; si pasa, el cuerpo a reenviar y sus métodos. */
  private async admit(
    req: Request,
    target: McpProxyTarget,
  ): Promise<Response | { body: string | undefined; methods: string[] }> {
    const raw = req.method === 'POST' ? await readLimited(req, this.maxBody) : undefined
    if (raw === null) return text(413, 'cuerpo demasiado grande')
    if (this.closed) return text(404, 'corrida desconocida')
    const parsed = raw === undefined ? undefined : parseBody(raw)
    if (parsed && 'error' in parsed) return text(400, parsed.error)
    const messages = parsed?.messages ?? []
    const methods = messages.map((m) => (typeof m.method === 'string' ? m.method : '?'))
    const denied = this.deny(target, messages, parsed?.batch === true)
    if (denied) {
      this.log.warn(`mcp ${target.id} ${logMethods(methods)} → 403 (${denied.reason})`)
      return denied.response
    }
    return { body: parsed?.body, methods }
  }

  /** La respuesta del MCP hacia el host: sin redirecciones, con sus headers del protocolo, y en
   *  streaming salvo un `tools/list` que hay que leer para `readOnly`. */
  private async relay(
    reply: Response,
    target: McpProxyTarget,
    methods: string[],
    controller: AbortController,
  ): Promise<{ response: Response; streaming: boolean }> {
    if (reply.status >= 300 && reply.status < 400) {
      await reply.body?.cancel()
      this.log.warn(`mcp ${target.id} ${logMethods(methods)} → ${reply.status}: no se sigue`)
      return {
        response: text(502, 'el MCP redirigió: el proxy no sigue redirecciones'),
        streaming: false,
      }
    }
    const headers = pick(reply.headers, UPSTREAM_HEADERS)
    const session = reply.headers.get('mcp-session-id')
    if (session) this.sessionsOf(target.id).add(session)
    if (target.policy?.readOnly && methods.includes('tools/list')) {
      const raw = reply.body ? await readLimitedStream(reply.body, this.maxBody) : ''
      if (raw === null) {
        return {
          response: text(502, 'la respuesta de tools/list es demasiado grande'),
          streaming: false,
        }
      }
      if (reply.ok) this.learn(target.id, raw)
      return { response: new Response(raw, { status: reply.status, headers }), streaming: false }
    }
    if (!reply.body)
      return { response: new Response(null, { status: reply.status, headers }), streaming: false }
    return {
      response: new Response(this.track(reply.body, controller), { status: reply.status, headers }),
      streaming: true,
    }
  }

  private get maxBody(): number {
    return this.limits.maxBodyBytes ?? DEFAULT_MAX_BODY
  }

  private sessionsOf(id: string): Set<string> {
    let sessions = this.sessions.get(id)
    if (!sessions) {
      sessions = new Set()
      this.sessions.set(id, sessions)
    }
    return sessions
  }

  private async forward(
    req: Request,
    target: McpProxyTarget,
    body: string | undefined,
    controller: AbortController,
  ): Promise<Response> {
    const send = async (force: boolean) => {
      const headers = pick(req.headers, HOST_HEADERS)
      // Una sesión del MCP sólo si la emitió en esta corrida: no se reusa la de otra.
      const session = req.headers.get('mcp-session-id')
      if (session && this.sessions.get(target.id)?.has(session)) {
        headers.set('mcp-session-id', session)
      }
      if (body !== undefined) headers.set('content-type', 'application/json')
      const token = await target.token(force)
      if (token) headers.set('authorization', `Bearer ${token}`)
      const timer = setTimeout(
        () => controller.abort('timeout'),
        this.limits.headersTimeoutMs ?? DEFAULT_HEADERS_TIMEOUT_MS,
      )
      try {
        return await this.fetchImpl(target.url, {
          method: req.method,
          headers,
          ...(body !== undefined ? { body } : {}),
          redirect: 'manual',
          signal: controller.signal,
        })
      } finally {
        clearTimeout(timer)
      }
    }
    const reply = await send(false)
    if (reply.status !== 401) return reply
    await reply.body?.cancel()
    return send(true)
  }

  /** `undefined` si pasa; si no, la respuesta (JSON-RPC, un error por cada request) y el motivo. */
  private deny(
    target: McpProxyTarget,
    messages: JsonRpcMessage[],
    batch: boolean,
  ): { response: Response; reason: string } | undefined {
    const policy = target.policy
    if (!policy || (!policy.readOnly && !policy.allowTools)) return undefined
    const blocked = messages.filter((m) => !this.allowed(target, m))
    if (blocked.length === 0) return undefined
    const errors = blocked.map((m) => ({
      jsonrpc: '2.0',
      id: m.id ?? null,
      error: { code: -32001, message: `no permitido por el runner: ${describe(m)}` },
    }))
    return {
      // Un batch se contesta con un batch; una request sola, con su error.
      response: Response.json(batch ? errors : errors[0], { status: 403 }),
      reason: logMethods(blocked.map(describe)),
    }
  }

  private allowed(target: McpProxyTarget, message: JsonRpcMessage): boolean {
    if (message.method === undefined) return isResponse(message)
    if (typeof message.method !== 'string') return false
    if (message.method.startsWith('notifications/') && message.id === undefined) return true
    if (!POLICY_METHODS.has(message.method)) return false
    if (message.method !== 'tools/call') return true
    const name = toolName(message)
    const { readOnly, allowTools } = target.policy ?? {}
    if (allowTools && !allowTools.includes(name)) return false
    if (readOnly && !this.readOnlyTools.get(target.id)?.has(name)) return false
    return true
  }

  /** De un `tools/list` (JSON o SSE), las tools con `readOnlyHint: true`. */
  private learn(id: string, raw: string): void {
    const tools = this.readOnlyTools.get(id) ?? new Set<string>()
    for (const payload of jsonPayloads(raw)) {
      for (const name of readOnlyNames(payload)) tools.add(name)
    }
    this.readOnlyTools.set(id, tools)
  }

  /** El body del MCP hacia el host: al terminar (o si el host se va) libera su lugar. */
  private track(
    body: ReadableStream<Uint8Array>,
    controller: AbortController,
  ): ReadableStream<Uint8Array> {
    const release = () => this.controllers.delete(controller)
    const reader = body.getReader()
    return new ReadableStream<Uint8Array>({
      async pull(stream) {
        try {
          const { done, value } = await reader.read()
          if (done) {
            release()
            stream.close()
          } else {
            stream.enqueue(value)
          }
        } catch (error) {
          release()
          stream.error(error)
        }
      },
      cancel(reason) {
        release()
        controller.abort(reason)
        return reader.cancel(reason)
      },
    })
  }
}

/** Las tools que un mensaje (o un batch) de `tools/list` marca `readOnlyHint: true`. */
function readOnlyNames(payload: unknown): string[] {
  const names: string[] = []
  for (const message of Array.isArray(payload) ? payload : [payload]) {
    const list = (message as { result?: { tools?: unknown } } | null)?.result?.tools
    if (!Array.isArray(list)) continue
    for (const tool of list as Array<{
      name?: unknown
      annotations?: { readOnlyHint?: unknown }
    }>) {
      if (typeof tool?.name === 'string' && tool.annotations?.readOnlyHint === true)
        names.push(tool.name)
    }
  }
  return names
}

function toolName(message: JsonRpcMessage): string {
  const name = message.params?.name
  return typeof name === 'string' ? name : '?'
}

function describe(message: JsonRpcMessage): string {
  if (message.method === 'tools/call') return `tools/call ${toolName(message)}`
  return typeof message.method === 'string' ? message.method : 'respuesta'
}

/** Los métodos para el log: sólo caracteres de un nombre de método, recortados, y en una línea. */
function logMethods(methods: string[]): string {
  if (methods.length === 0) return '-'
  return methods
    .slice(0, 10)
    .map((m) => m.replace(/[^\w/.$ -]/g, '?').slice(0, 64))
    .join(',')
}

/** Una respuesta del host a un pedido del servidor: `id` y `result` o `error`. */
function isResponse(message: JsonRpcMessage): boolean {
  const keys = message as Record<string, unknown>
  return 'id' in keys && ('result' in keys || 'error' in keys)
}

/**
 * El cuerpo de un POST: JSON-RPC (un mensaje o un batch), vuelto a serializar. Se rechaza lo que no
 * es JSON, lo que no son objetos, y una clave desconocida en los niveles que el proxy interpreta
 * (`unknownKey`): así no hay `paramſ` ni `Method` que un parser con plegado lea en vez de la clave
 * que filtró el proxy. Lo de adentro de `arguments` es de la tool y pasa tal cual (re-serializado).
 */
function parseBody(raw: string): Parsed | { error: string } {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return { error: 'JSON-RPC ilegible' }
  }
  const batch = Array.isArray(parsed)
  const list = batch ? (parsed as unknown[]) : [parsed]
  if (
    list.length === 0 ||
    list.some((m) => typeof m !== 'object' || m === null || Array.isArray(m))
  ) {
    return { error: 'JSON-RPC inválido' }
  }
  for (const message of list as Array<Record<string, unknown>>) {
    const unknown = unknownKey(message)
    if (unknown !== undefined)
      return { error: `clave desconocida en el mensaje: ${JSON.stringify(unknown)}` }
  }
  return { body: JSON.stringify(parsed), batch, messages: list as JsonRpcMessage[] }
}

/** La primera clave que no es del protocolo: en el mensaje, o en los `params` de un `tools/call`. */
function unknownKey(message: Record<string, unknown>): string | undefined {
  const top = Object.keys(message).find((key) => !MESSAGE_KEYS.has(key))
  if (top !== undefined) return top.slice(0, 40)
  if (message.method !== 'tools/call') return undefined
  const params = message.params
  if (typeof params !== 'object' || params === null || Array.isArray(params)) return 'params'
  const inner = Object.keys(params).find((key) => !TOOL_CALL_PARAMS.has(key))
  return inner === undefined ? undefined : `params.${inner.slice(0, 40)}`
}

/** Un cuerpo JSON, o los `data:` de un stream SSE. */
function jsonPayloads(raw: string): unknown[] {
  const trimmed = raw.trim()
  const chunks =
    trimmed.startsWith('{') || trimmed.startsWith('[')
      ? [trimmed]
      : trimmed
          .split(/\r?\n\r?\n/)
          .map((event) =>
            event
              .split(/\r?\n/)
              .filter((line) => line.startsWith('data:'))
              .map((line) => line.slice(5).trimStart())
              .join('\n'),
          )
          .filter(Boolean)
  const out: unknown[] = []
  for (const chunk of chunks) {
    try {
      out.push(JSON.parse(chunk))
    } catch {
      // Un evento que no es JSON no declara tools.
    }
  }
  return out
}

function pick(from: Headers, names: string[]): Headers {
  const headers = new Headers()
  for (const name of names) {
    const value = from.get(name)
    if (value !== null) headers.set(name, value)
  }
  return headers
}

function text(status: number, message: string): Response {
  return Response.json({ error: message }, { status })
}

/** El cuerpo como texto, o `null` si pasa de `max`. */
async function readLimited(req: Request, max: number): Promise<string | null> {
  if (!req.body) return ''
  return readLimitedStream(req.body, max)
}

async function readLimitedStream(
  body: ReadableStream<Uint8Array>,
  max: number,
): Promise<string | null> {
  const reader = body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > max) {
      await reader.cancel()
      return null
    }
    chunks.push(value)
  }
  return Buffer.concat(chunks).toString('utf8')
}
