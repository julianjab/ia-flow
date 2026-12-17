/**
 * El proxy de MCP de una corrida en un host con identidad (`/v1/runs/<run>/mcp/<id>`): el host le
 * habla al MCP por el runner y el runner pone la credencial. Ningún secreto de MCP sale del runner
 * —ni el token ni la URL, que puede llevar uno—: el host sólo nombra el id, y sólo los del agente
 * de esa corrida.
 *
 * Lo que entra del host no pasa al MCP: de sus headers sólo los del protocolo (`HOST_HEADERS`), nada
 * de su `Authorization`, cookies ni hop-by-hop. No sigue redirecciones. Lo que vuelve del MCP, con
 * la misma lista. Una entrada con `readOnly`/`allowTools` filtra los `tools/call` (también dentro de
 * un batch) y falla cerrado. El log lleva id, métodos, status y duración: nunca headers ni cuerpos.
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
  /** Streams abiertos a la vez por corrida. Default: 8. */
  maxStreams?: number
}

/** Del host al MCP sólo pasan estos: los del transporte Streamable HTTP. */
const HOST_HEADERS = [
  'accept',
  'content-type',
  'mcp-session-id',
  'mcp-protocol-version',
  'last-event-id',
]
/** Del MCP al host, lo mismo. */
const UPSTREAM_HEADERS = ['content-type', 'mcp-session-id', 'mcp-protocol-version', 'cache-control']
const METHODS = new Set(['GET', 'POST', 'DELETE'])

const DEFAULT_MAX_BODY = 5 * 1024 * 1024
const DEFAULT_HEADERS_TIMEOUT_MS = 30_000
const DEFAULT_MAX_STREAMS = 8

interface JsonRpcMessage {
  jsonrpc?: unknown
  id?: unknown
  method?: unknown
  params?: { name?: unknown } & Record<string, unknown>
}

export class RunMcpProxy {
  private readonly controllers = new Set<AbortController>()
  /** Por MCP: las tools que su `tools/list` marcó `readOnlyHint` en esta corrida. */
  private readonly readOnlyTools = new Map<string, Set<string>>()
  private closed = false

  constructor(
    private readonly log: Logger,
    private readonly limits: McpProxyLimits = {},
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  get open(): number {
    return this.controllers.size
  }

  /** La corrida terminó: se cortan los streams abiertos y no se abre ninguno más. */
  close(): void {
    this.closed = true
    for (const controller of this.controllers) controller.abort('la corrida terminó')
    this.controllers.clear()
  }

  async handle(req: Request, target: McpProxyTarget): Promise<Response> {
    const started = Date.now()
    const request = await this.admit(req, target)
    if (request instanceof Response) return request
    const { body, methods } = request
    const controller = new AbortController()
    this.controllers.add(controller)
    let streaming = false
    try {
      const reply = await this.forward(req, target, body, controller)
      this.log.info(
        `mcp ${target.id} ${req.method} ${methods || '-'} → ${reply.status} (${Date.now() - started} ms)`,
      )
      const response = await this.relay(reply, target, methods, controller)
      streaming = response.streaming
      return response.response
    } catch (error) {
      const reason = controller.signal.aborted ? 'cortado' : (error as Error).name
      this.log.warn(`mcp ${target.id} ${methods || '-'} → 502 (${reason})`)
      return text(502, 'el MCP no respondió')
    } finally {
      if (!streaming) this.controllers.delete(controller)
    }
  }

  /** Lo que se rechaza antes de ir al MCP; si pasa, el cuerpo y sus métodos (para el log). */
  private async admit(
    req: Request,
    target: McpProxyTarget,
  ): Promise<Response | { body: string | undefined; methods: string }> {
    if (this.closed) return text(404, 'corrida desconocida')
    if (!METHODS.has(req.method)) return text(405, 'método no soportado')
    if (this.controllers.size >= (this.limits.maxStreams ?? DEFAULT_MAX_STREAMS)) {
      return text(429, 'demasiados streams abiertos en esta corrida')
    }
    const body = req.method === 'POST' ? await readLimited(req, this.maxBody) : undefined
    if (body === null) return text(413, 'cuerpo demasiado grande')
    const batch = body?.trimStart().startsWith('[') === true
    const messages = body ? parseMessages(body) : []
    const methods = messages.map((m) => String(m.method ?? '?')).join(',')
    const denied = this.deny(target, body, messages, batch)
    if (denied) {
      this.log.warn(`mcp ${target.id} ${methods} → 403 (${denied.reason})`)
      return denied.response
    }
    return { body, methods }
  }

  /** La respuesta del MCP hacia el host: sin redirecciones, con sus headers del protocolo, y en
   *  streaming salvo un `tools/list` que hay que leer para `readOnly`. */
  private async relay(
    reply: Response,
    target: McpProxyTarget,
    methods: string,
    controller: AbortController,
  ): Promise<{ response: Response; streaming: boolean }> {
    if (reply.status >= 300 && reply.status < 400) {
      await reply.body?.cancel()
      this.log.warn(`mcp ${target.id} ${methods} → ${reply.status}: no se sigue`)
      return {
        response: text(502, 'el MCP redirigió: el proxy no sigue redirecciones'),
        streaming: false,
      }
    }
    const headers = pick(reply.headers, UPSTREAM_HEADERS)
    if (target.policy?.readOnly && methods.split(',').includes('tools/list')) {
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

  private async forward(
    req: Request,
    target: McpProxyTarget,
    body: string | undefined,
    controller: AbortController,
  ): Promise<Response> {
    const send = async (force: boolean) => {
      const headers = pick(req.headers, HOST_HEADERS)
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
    body: string | undefined,
    messages: JsonRpcMessage[],
    batch: boolean,
  ): { response: Response; reason: string } | undefined {
    const policy = target.policy
    if (!policy || (!policy.readOnly && !policy.allowTools)) return undefined
    // Con política, un POST que no se puede leer no pasa: no se puede saber qué llama.
    if (body !== undefined && body.trim() !== '' && messages.length === 0) {
      return { response: text(400, 'JSON-RPC ilegible'), reason: 'cuerpo ilegible' }
    }
    const blocked = messages.filter((m) => m.method === 'tools/call' && !this.allowed(target, m))
    if (blocked.length === 0) return undefined
    const errors = blocked.map((m) => ({
      jsonrpc: '2.0',
      id: m.id ?? null,
      error: { code: -32001, message: `tool no permitida por el runner: ${toolName(m)}` },
    }))
    return {
      // Un batch se contesta con un batch; una request sola, con su error.
      response: Response.json(batch ? errors : errors[0], { status: 403 }),
      reason: blocked.map(toolName).join(','),
    }
  }

  private allowed(target: McpProxyTarget, message: JsonRpcMessage): boolean {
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

function parseMessages(body: string): JsonRpcMessage[] {
  try {
    const parsed = JSON.parse(body) as unknown
    const list = Array.isArray(parsed) ? parsed : [parsed]
    return list.filter((m): m is JsonRpcMessage => typeof m === 'object' && m !== null)
  } catch {
    return []
  }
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
