/**
 * `POST /hooks/:installation/:fuente`: el webhook genérico, público como el de GitHub y con firma
 * obligatoria. En orden:
 * - una fuente que no existe, otra instalación, o una firma o un timestamp que no valen → 401 sin
 *   detalle (no dice si la fuente existe);
 * - más de 1 MB → 413; pasado el límite de tasa de la fuente → 429 con `Retry-After`;
 * - un body que no es un objeto JSON o sin nombre de evento → 400;
 * - si no, 202 y el evento sigue en segundo plano (`deliver`).
 * El log dice la fuente, el código y el tipo; nunca el body ni el secreto.
 */
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { DomainEvent } from '@ia-flow/agent-engine'
import type { HookSources } from './HookSources.js'
import { hookEvent } from './hookEvent.js'
import { verifyHook } from './signature.js'
import type { TokenBucket } from './TokenBucket.js'

export const HOOK_PATH = /^\/hooks\/(\d+)\/([a-z][a-z0-9-]{1,39})\/?$/
/** Un webhook genérico es un evento, no un archivo. */
export const HOOK_MAX_BYTES = 1024 * 1024

export interface HookHandlerOptions {
  /** La instalación de este runner: la de cualquier otra ruta es un 401. */
  installation: number
  sources: Pick<HookSources, 'get' | 'secretOf'>
  bucket: Pick<TokenBucket, 'take'>
  /** Lo que sigue después del 202: guardar la muestra y despachar. */
  deliver: (event: DomainEvent<Record<string, unknown>>) => void
  log: (line: string) => void
  nowS?: () => number
}

const header = (req: IncomingMessage, name: string): string | undefined => {
  const value = req.headers[name]
  return Array.isArray(value) ? value[0] : value
}

function send(res: ServerResponse, status: number, body: Record<string, unknown> = {}): true {
  res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body))
  return true
}

/** El body crudo, o `undefined` si pasó el tope (deja de leer en cuanto lo pasa). */
async function readCapped(req: IncomingMessage): Promise<Buffer | undefined> {
  const declared = Number(header(req, 'content-length'))
  if (declared > HOOK_MAX_BYTES) return undefined
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    size += (chunk as Buffer).length
    if (size > HOOK_MAX_BYTES) return undefined
    chunks.push(chunk as Buffer)
  }
  return Buffer.concat(chunks)
}

function parseObject(body: Buffer): Record<string, unknown> | undefined {
  try {
    const value: unknown = JSON.parse(body.toString('utf8'))
    return value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : undefined
  } catch {
    return undefined
  }
}

export function hookHandler(options: HookHandlerOptions) {
  const nowS = options.nowS ?? (() => Math.floor(Date.now() / 1000))
  return {
    async handle(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
      const match = HOOK_PATH.exec(new URL(req.url ?? '/', 'http://runner').pathname)
      if (!match) return false
      const [, installation, name] = match as unknown as [string, string, string]
      const done = (status: number, body?: Record<string, unknown>, detail = '') => {
        options.log(`hook ${name}: ${status}${detail}`)
        return send(res, status, body)
      }
      if (req.method !== 'POST') return done(405)
      const source = options.sources.get(name)
      const secret = options.sources.secretOf(name)
      const body = await readCapped(req)
      if (!body) return done(413)
      const signature = header(req, 'x-ia-flow-signature')
      if (
        Number(installation) !== options.installation ||
        !source ||
        !secret ||
        !verifyHook(secret, header(req, 'x-ia-flow-timestamp'), signature, body, nowS())
      ) {
        return done(401)
      }
      const token = options.bucket.take(name)
      if (!token.allowed) {
        res.setHeader('retry-after', String(token.retryAfterS))
        return done(429)
      }
      const payload = parseObject(body)
      if (!payload) return done(400, { error: 'el body tiene que ser un objeto JSON' })
      const event = hookEvent({
        source,
        signature: signature as string,
        payload,
        ...(header(req, 'x-ia-flow-event') ? { event: header(req, 'x-ia-flow-event') } : {}),
        ...(header(req, 'x-ia-flow-delivery')
          ? { delivery: header(req, 'x-ia-flow-delivery') }
          : {}),
      })
      if ('problem' in event) return done(400, { error: event.problem })
      done(202, { id: event.id }, ` ${event.type}`)
      options.deliver(event)
      return true
    },
  }
}
