/**
 * El borde HTTP del runner — `node:http`, sin framework. Réplica acotada de `routes/webhooks.ts`
 * de ia-flow:
 *
 *   POST /api/webhooks/github   firma HMAC (`IA_FLOW_WEBHOOK_SECRET`) → 202 y el delivery sigue
 *                               en background. Sin secreto configurado responde 503: la ruta está
 *                               pensada para quedar expuesta a internet y dispara agentes, así
 *                               que falla CERRADA, nunca abierta.
 *   POST /api/app/forwarded     un webhook que el runner compartido le reenvía a este, el runner
 *                               propio de una instalación (B7): firma HMAC con el secreto de
 *                               registro (`IA_FLOW_APP_FORWARD_SECRET`) en
 *                               `x-ia-flow-forward-signature`, mismo esquema que GitHub. Después,
 *                               el mismo camino que un webhook. Sin secreto, 503; firma mala, 401.
 *   GET  /api/webhooks/status   qué escucha el runner — sólo lectura, sin datos sensibles.
 *   GET  /health                el proceso contesta: la probe de k8s y el healthcheck del
 *                               balanceador. No mira GitHub ni la base — un 200 es "sigo vivo".
 *   GET  /metrics               las métricas en formato Prometheus (`telemetry/metrics.ts`), si
 *                               el que arma el servidor las pasa.
 *
 * Responde ANTES de traducir y despachar: GitHub corta el delivery a los 10 s y una corrida de un
 * agente dura minutos. La contracara es que un error de traducción no le llega a GitHub como
 * fallo — queda en el log del runner.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { GithubWebhookVerifier } from '@ia-flow/github-webhook'

import type { Delivery } from '../intake/dispatch.js'

export type { Delivery }

export const GITHUB_WEBHOOK_PATH = '/api/webhooks/github'
/** Donde el runner propio recibe los webhooks que le reenvía el compartido. */
export const FORWARDED_PATH = '/api/app/forwarded'
/** La firma de un reenvío: `sha256=<hex>` del HMAC-SHA256 de `${timestamp}.${cuerpo}` con el
 *  secreto de registro. */
export const FORWARD_SIGNATURE_HEADER = 'x-ia-flow-forward-signature'
/** Cuándo se firmó un reenvío (segundos unix): entra en la firma, así un reenvío capturado no se
 *  puede repetir fuera de la ventana. */
export const FORWARD_TIMESTAMP_HEADER = 'x-ia-flow-forward-timestamp'
/** Cuánto puede diferir el timestamp de un reenvío del reloj del runner propio, para cada lado. */
export const FORWARD_WINDOW_SECONDS = 300
const STATUS_PATH = '/api/webhooks/status'
export const HEALTH_PATH = '/health'
export const METRICS_PATH = '/metrics'
/** El tope de GitHub para un payload de webhook. */
const MAX_BODY_BYTES = 25 * 1024 * 1024
/** Cuántos delivery ids recordar para descartar reintentos de GitHub. */
const DEDUPE_WINDOW = 1000

export interface WebhookServerOptions {
  /** `undefined` o vacío: POST responde 503. */
  secret: string | undefined
  /** El secreto de registro de un runner propio (`IA_FLOW_APP_FORWARD_SECRET`). Sin él,
   *  `POST /api/app/forwarded` responde 503. */
  forwardSecret?: string | undefined
  /** Sigue en background después del 202 — sus errores sólo se loguean. */
  onDelivery: (delivery: Delivery) => Promise<void>
  /** Antes de `onDelivery`, sólo para los que llegan de GitHub (no los reenviados): `true` si otro
   *  se hizo cargo (el compartido lo reenvió al runner propio) y este no lo procesa. `raw`: los
   *  bytes firmados. */
  divert?: (delivery: Delivery, raw: Buffer) => boolean
  /** El reloj (ms) con el que se juzga la ventana de un reenvío. Default: `Date.now`. */
  now?: () => number
  /** Lo que `GET /api/webhooks/status` agrega a la respuesta. */
  status?: () => Record<string, unknown>
  /** El texto de `GET /metrics` (Prometheus). Sin esto, la ruta no existe. Es pública como
   *  `/health`: el ingress a internet sólo publica el webhook, y no lleva secretos. */
  metrics?: () => string
  /** La API de la web (`http/ApiRouter.ts`): si atiende la ruta, el webhook no la ve. */
  api?: { handle(req: IncomingMessage, res: ServerResponse): Promise<boolean> }
  log: (line: string) => void
}

/** De dónde llegó un delivery: de GitHub, o reenviado por el runner compartido. */
export type DeliveryOrigin = 'github' | 'forwarded'

/** Qué ruta recibe deliveries, y de dónde vienen. */
function deliveryOrigin(
  method: string | undefined,
  path: string | undefined,
): DeliveryOrigin | undefined {
  if (method !== 'POST') return undefined
  if (path === GITHUB_WEBHOOK_PATH) return 'github'
  if (path === FORWARDED_PATH) return 'forwarded'
  return undefined
}

/** Quién firma una ruta de deliveries: con qué secreto, en qué header y qué falta sin él. */
interface Gate {
  verifier: GithubWebhookVerifier | undefined
  header: string
  missing: string
  /** La firma cubre `${timestamp}.${cuerpo}` y el timestamp tiene que estar en la ventana (los
   *  reenvíos). Sin esto, la firma es del cuerpo solo (GitHub). */
  stamped?: true
}

function send(res: ServerResponse, status: number, body: Record<string, unknown>): void {
  res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body))
}

class BodyTooLarge extends Error {}

async function readBody(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    size += (chunk as Buffer).length
    if (size > MAX_BODY_BYTES) throw new BodyTooLarge()
    chunks.push(chunk as Buffer)
  }
  return Buffer.concat(chunks)
}

const header = (req: IncomingMessage, name: string): string | undefined => {
  const value = req.headers[name]
  return Array.isArray(value) ? value[0] : value
}

export function createWebhookServer(opts: WebhookServerOptions): Server {
  const secret = opts.secret?.trim() || undefined
  const verifier = secret ? new GithubWebhookVerifier(secret) : undefined
  const forwardSecret = opts.forwardSecret?.trim() || undefined
  const gates: Record<DeliveryOrigin, Gate> = {
    github: { verifier, header: 'x-hub-signature-256', missing: 'IA_FLOW_WEBHOOK_SECRET' },
    forwarded: {
      verifier: forwardSecret ? new GithubWebhookVerifier(forwardSecret) : undefined,
      header: FORWARD_SIGNATURE_HEADER,
      missing: 'IA_FLOW_APP_FORWARD_SECRET',
      stamped: true,
    },
  }
  const seen = new Set<string>()

  /** El body, si está firmado por GitHub — o `undefined` si ya se respondió el rechazo (sin
   *  secreto, demasiado grande, firma inválida). La firma es sobre los bytes crudos: se verifica
   *  ANTES de parsear. */
  async function signedBody(
    req: IncomingMessage,
    res: ServerResponse,
    deliveryId: string | undefined,
    gate: Gate,
  ): Promise<Buffer | undefined> {
    const { verifier } = gate
    if (!verifier) {
      opts.log(`webhook rechazado: ${gate.missing} no está configurado`)
      send(res, 503, { error: `${gate.missing} no está configurado` })
      return undefined
    }
    let raw: Buffer
    try {
      raw = await readBody(req)
    } catch (err) {
      if (!(err instanceof BodyTooLarge)) throw err
      send(res, 413, { error: 'payload demasiado grande' })
      return undefined
    }
    const signed = gate.stamped ? stamped(req, res, raw, deliveryId) : raw
    if (!signed) return undefined
    if (!verifier.verify(signed, header(req, gate.header))) {
      opts.log(`webhook rechazado: firma inválida (delivery ${deliveryId ?? '?'})`)
      send(res, 401, { error: 'firma inválida' })
      return undefined
    }
    return raw
  }

  /** Lo firmado de un reenvío (`${timestamp}.${cuerpo}`), o `undefined` si ya se respondió el
   *  rechazo: sin delivery id (el dedupe no lo cubriría), sin timestamp o fuera de la ventana. El
   *  dedupe por delivery id cubre la repetición dentro de la ventana. */
  function stamped(
    req: IncomingMessage,
    res: ServerResponse,
    raw: Buffer,
    deliveryId: string | undefined,
  ): Buffer | undefined {
    if (!deliveryId) {
      send(res, 400, { error: 'un reenvío necesita x-github-delivery' })
      return undefined
    }
    const ts = Number(header(req, FORWARD_TIMESTAMP_HEADER))
    const nowSeconds = Math.floor((opts.now ?? Date.now)() / 1000)
    if (!Number.isInteger(ts) || Math.abs(nowSeconds - ts) > FORWARD_WINDOW_SECONDS) {
      opts.log(`reenvío rechazado: timestamp fuera de la ventana (delivery ${deliveryId})`)
      send(res, 401, { error: 'timestamp fuera de la ventana' })
      return undefined
    }
    return Buffer.concat([Buffer.from(`${ts}.`), raw])
  }

  /** Si GitHub ya mandó este delivery (un reintento); si no, lo recuerda. */
  function isDuplicate(deliveryId: string | undefined): boolean {
    if (!deliveryId) return false
    if (seen.has(deliveryId)) return true
    seen.add(deliveryId)
    // Set conserva el orden de inserción: el primero es el más viejo.
    if (seen.size > DEDUPE_WINDOW) seen.delete(seen.values().next().value as string)
    return false
  }

  async function github(
    req: IncomingMessage,
    res: ServerResponse,
    origin: DeliveryOrigin,
  ): Promise<void> {
    const deliveryId = header(req, 'x-github-delivery')
    const raw = await signedBody(req, res, deliveryId, gates[origin])
    if (!raw) return

    const event = header(req, 'x-github-event') ?? 'unknown'
    if (event === 'ping') return send(res, 200, { ok: true, pong: true })

    let payload: Record<string, unknown>
    try {
      payload = JSON.parse(raw.toString('utf-8')) as Record<string, unknown>
    } catch {
      return send(res, 400, { error: 'body JSON inválido' })
    }
    if (isDuplicate(deliveryId)) {
      return send(res, 200, { ok: true, duplicate: true, delivery: deliveryId })
    }

    send(res, 202, { ok: true, accepted: true, event, delivery: deliveryId })
    const delivery: Delivery = { event, id: deliveryId, payload }
    if (origin === 'github' && opts.divert?.(delivery, raw)) return
    opts.onDelivery(delivery).catch((err: unknown) => {
      // Que un "Redeliver" manual desde GitHub (mismo id) pueda reintentarlo.
      if (deliveryId) seen.delete(deliveryId)
      opts.log(
        `webhook ${event} (${deliveryId ?? '?'}) falló: ${err instanceof Error ? err.message : String(err)}`,
      )
    })
  }

  /** Lo que mira la plataforma (la probe, Prometheus): sin token ni secreto. */
  function probe(path: string | undefined, res: ServerResponse): boolean {
    if (path === HEALTH_PATH) {
      send(res, 200, { ok: true })
      return true
    }
    if (path === METRICS_PATH && opts.metrics) {
      res.writeHead(200, { 'content-type': 'text/plain; version=0.0.4' }).end(opts.metrics())
      return true
    }
    return false
  }

  return createServer((req, res) => {
    const path = (req.url ?? '').split('?')[0]
    const handle = async () => {
      const origin = deliveryOrigin(req.method, path)
      if (origin) return github(req, res, origin)
      if (req.method === 'GET' && probe(path, res)) return
      if (await opts.api?.handle(req, res)) return
      if (req.method === 'GET' && path === STATUS_PATH) {
        return send(res, 200, {
          endpoint: GITHUB_WEBHOOK_PATH,
          secretConfigured: Boolean(verifier),
          ...opts.status?.(),
        })
      }
      send(res, 404, { error: 'not found' })
    }
    handle().catch((err: unknown) => {
      opts.log(`servidor: ${err instanceof Error ? err.message : String(err)}`)
      if (!res.headersSent) send(res, 500, { error: 'error interno' })
    })
  })
}
