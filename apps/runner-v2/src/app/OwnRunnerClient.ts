/**
 * La única salida del runner compartido hacia la URL de un runner propio (B7): el `GET
 * <url>/api/app/info` del registro y cada reenvío firmado. Esa URL la escribe un admin de una
 * instalación, así que es una puerta a SSRF desde el compartido: antes de CADA llamada se valida
 * (no sólo al registrar) y se resuelve el host.
 *
 * - Sólo `https:`, sin credenciales en la URL.
 * - Ninguna dirección del host (literal o resuelta por DNS) puede ser loopback, privada,
 *   link-local (la metadata de la nube, 169.254.169.254), CGNAT, multicast, `0.0.0.0/8` ni
 *   reservada, tampoco IPv4 mapeada o embebida en IPv6.
 * - `allowLoopback` (`IA_FLOW_APP_ALLOW_LOOPBACK_RUNNERS=1`, apagado por defecto) habilita SÓLO
 *   `http(s)://127.0.0.1`, `localhost` y `[::1]`: el par de runners en una máquina de desarrollo.
 * - La conexión va a LA IP validada en ese mismo intento (`nodeRequest`: `lookup` fijo y
 *   `servername` para el SNI y el certificado): un DNS que cambia entre la validación y la
 *   conexión (rebinding) no la desvía.
 * - Timeout corto; un 3xx es un error, nunca se sigue.
 */
import { lookup } from 'node:dns/promises'
import { request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { isIP } from 'node:net'

/** Cuánto se espera al otro lado. */
export const OWN_RUNNER_TIMEOUT_MS = 5_000

/** La URL no se puede llamar: el motivo es propio, nunca del otro lado. */
export class UrlNotAllowedError extends Error {}

/** El otro lado no contestó bien (red, timeout, 3xx, no 2xx). El mensaje es propio. */
export class RunnerUnreachableError extends Error {}

/** Las direcciones de un host (DNS). Inyectable: los tests no resuelven nada. */
export type ResolveHost = (hostname: string) => Promise<string[]>

export const resolveWithDns: ResolveHost = async (hostname) =>
  (await lookup(hostname, { all: true, verbatim: true })).map((entry) => entry.address)

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1'])

function octets(ip: string): number[] {
  return ip.split('.').map(Number)
}

/** Por qué una IPv4 no es pública, o `undefined` si lo es. */
function blockedV4(ip: string): string | undefined {
  const [a = 0, b = 0] = octets(ip)
  if (a === 0) return 'red 0.0.0.0/8'
  if (a === 127) return 'loopback'
  if (a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)) return 'privada'
  if (a === 169 && b === 254) return 'link-local'
  if (a === 100 && b >= 64 && b <= 127) return 'CGNAT'
  if (a >= 224) return 'multicast o reservada'
  return undefined
}

/** Los 8 grupos de 16 bits de una IPv6 (con un IPv4 al final, si lo trae). */
function hextets(ip: string): number[] {
  let text = ip.split('%')[0] as string
  const v4 = /(\d+\.\d+\.\d+\.\d+)$/.exec(text)
  if (v4) {
    const [a = 0, b = 0, c = 0, d = 0] = octets(v4[1] as string)
    text = `${text.slice(0, -(v4[1] as string).length)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`
  }
  const [head = '', tail] = text.split('::')
  const parse = (part: string) => (part ? part.split(':').map((group) => parseInt(group, 16)) : [])
  const left = parse(head)
  const right = tail === undefined ? [] : parse(tail)
  const zeros = tail === undefined ? [] : new Array(8 - left.length - right.length).fill(0)
  return [...left, ...zeros, ...right]
}

/** Si los grupos `[from, to)` son todos cero. */
const zeros = (g: number[], from: number, to: number) => g.slice(from, to).every((x) => x === 0)

/** La IPv4 que embebe una IPv6, si la embebe: mapeada (`::ffff:a.b.c.d`), compatible (`::a.b.c.d`)
 *  o NAT64 (`64:ff9b::/96`). */
function embeddedV4(g: number[]): string | undefined {
  const [g0, g1, , , , g5 = 0, g6 = 0, g7 = 0] = g
  const v4 = `${g6 >> 8}.${g6 & 0xff}.${g7 >> 8}.${g7 & 0xff}`
  if (zeros(g, 0, 5) && (g5 === 0xffff || g5 === 0)) return v4
  if (g0 === 0x64 && g1 === 0xff9b && zeros(g, 2, 6)) return v4
  return undefined
}

/** Por qué una IPv6 no es pública, o `undefined` si lo es. */
function blockedV6(ip: string): string | undefined {
  const g = hextets(ip)
  if (g.length !== 8 || g.some((group) => Number.isNaN(group))) return 'IPv6 inválida'
  const g0 = g[0] as number
  if (zeros(g, 0, 7)) return 'loopback, sin especificar o reservada'
  const v4 = embeddedV4(g)
  if (v4 !== undefined) {
    const reason = blockedV4(v4)
    return reason ? `${reason} (IPv4 en IPv6)` : undefined
  }
  if ((g0 & 0xfe00) === 0xfc00) return 'privada (fc00::/7)'
  if ((g0 & 0xffc0) === 0xfe80) return 'link-local (fe80::/10)'
  if ((g0 & 0xff00) === 0xff00) return 'multicast'
  return undefined
}

/** Por qué una dirección IP no es pública, o `undefined` si lo es. Puro. */
export function blockedAddress(ip: string): string | undefined {
  const family = isIP(ip.split('%')[0] as string)
  if (family === 4) return blockedV4(ip)
  if (family === 6) return blockedV6(ip)
  return 'no es una IP'
}

/** A dónde se conecta: la URL (su hostname va en `Host` y en el SNI) y la IP ya validada. */
export interface PinnedTarget {
  url: URL
  address: string
  family: 4 | 6
}

export interface OutboundRequest {
  method: 'GET' | 'POST'
  headers: Record<string, string>
  body?: Buffer
  timeoutMs: number
}

export interface OutboundResponse {
  status: number
  body: Buffer
}

/** Abre la conexión. Inyectable: los tests ven a qué IP se conectó sin tocar la red. */
export type RequestPort = (
  target: PinnedTarget,
  request: OutboundRequest,
) => Promise<OutboundResponse>

/** Lo más que se lee de una respuesta del otro lado. */
const MAX_RESPONSE_BYTES = 64 * 1024

class TimedOut extends Error {}

/**
 * `node:http(s).request` con un `lookup` que siempre devuelve la IP validada: el socket va a ESA
 * IP aunque el DNS cambie, y con `servername` el certificado se valida contra el hostname. No
 * sigue redirecciones (node no las sigue) y corta todo al `timeoutMs`.
 */
export const nodeRequest: RequestPort = (target, request) =>
  new Promise((resolve, reject) => {
    const { url, address, family } = target
    const hostname = url.hostname.replace(/^\[|\]$/g, '')
    const pinned = (
      _host: string,
      options: { all?: boolean },
      callback: (...args: unknown[]) => void,
    ) => {
      if (options?.all) callback(null, [{ address, family }])
      else callback(null, address, family)
    }
    const options = {
      method: request.method,
      headers: request.headers,
      lookup: pinned as never,
      ...(url.protocol === 'https:' ? { servername: hostname } : {}),
    }
    const send = url.protocol === 'https:' ? httpsRequest : httpRequest
    const req = send(url, options, (res) => {
      const chunks: Buffer[] = []
      let size = 0
      res.on('data', (chunk: Buffer) => {
        size += chunk.length
        if (size <= MAX_RESPONSE_BYTES) chunks.push(chunk)
      })
      res.on('end', () => {
        clearTimeout(timer)
        resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks) })
      })
      res.on('error', (error) => {
        clearTimeout(timer)
        reject(error)
      })
    })
    const timer = setTimeout(() => req.destroy(new TimedOut()), request.timeoutMs)
    req.on('error', (error) => {
      clearTimeout(timer)
      reject(error)
    })
    req.end(request.body)
  })

function parseRunnerUrl(raw: string): URL {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    throw new UrlNotAllowedError('URL no permitida: no es una URL')
  }
  if (url.username || url.password) {
    throw new UrlNotAllowedError('URL no permitida: lleva credenciales')
  }
  return url
}

/** La primera dirección, si TODAS son públicas; si alguna no lo es, `UrlNotAllowedError`. */
function allowedAddress(host: string, addresses: string[]): string {
  const [first] = addresses
  if (first === undefined) throw new UrlNotAllowedError(`URL no permitida: ${host} no resuelve`)
  for (const address of addresses) {
    const reason = blockedAddress(address)
    if (reason) throw new UrlNotAllowedError(`URL no permitida: ${host} es una dirección ${reason}`)
  }
  return first
}

export interface OwnRunnerClientOptions {
  request?: RequestPort
  resolve?: ResolveHost
  /** Sólo desarrollo: `http(s)://127.0.0.1|localhost|[::1]`. */
  allowLoopback?: boolean
  timeoutMs?: number
}

export class OwnRunnerClient {
  private readonly request: RequestPort
  private readonly resolve: ResolveHost
  private readonly timeoutMs: number

  constructor(private readonly options: OwnRunnerClientOptions = {}) {
    this.request = options.request ?? nodeRequest
    this.resolve = options.resolve ?? resolveWithDns
    this.timeoutMs = options.timeoutMs ?? OWN_RUNNER_TIMEOUT_MS
  }

  /** La URL y la IP a la que conectarse, si se puede llamar ahora; si no, `UrlNotAllowedError`. */
  async check(raw: string): Promise<PinnedTarget> {
    const url = parseRunnerUrl(raw)
    const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase()
    const httpish = url.protocol === 'http:' || url.protocol === 'https:'
    if (this.options.allowLoopback && LOOPBACK_HOSTS.has(host) && httpish) {
      return host === '::1'
        ? { url, address: '::1', family: 6 }
        : { url, address: '127.0.0.1', family: 4 }
    }
    if (url.protocol !== 'https:') {
      throw new UrlNotAllowedError(`URL no permitida: sólo https (llegó ${url.protocol})`)
    }
    const address = allowedAddress(host, await this.addressesOf(host))
    return { url, address, family: isIP(address.split('%')[0] as string) === 6 ? 6 : 4 }
  }

  /** Las direcciones del host: él mismo si es una IP literal; si no, el DNS. */
  private async addressesOf(host: string): Promise<string[]> {
    if (isIP(host) !== 0) return [host]
    try {
      return await this.resolve(host)
    } catch {
      throw new UrlNotAllowedError(`URL no permitida: ${host} no resuelve`)
    }
  }

  /**
   * `path` relativo a la URL base del runner, validada y resuelta en este mismo intento: la
   * conexión va a la IP que se validó. Un 3xx, un no-2xx, un error de red o el timeout son
   * `RunnerUnreachableError`, sin nada del cuerpo de la respuesta.
   */
  async call(
    base: string,
    path: string,
    init: Omit<OutboundRequest, 'timeoutMs'>,
  ): Promise<OutboundResponse> {
    const pinned = await this.check(base)
    const href = pinned.url.href
    const url = new URL(path, href.endsWith('/') ? href : `${href}/`)
    let response: OutboundResponse
    try {
      response = await this.request({ ...pinned, url }, { ...init, timeoutMs: this.timeoutMs })
    } catch (error) {
      throw new RunnerUnreachableError(
        error instanceof TimedOut || (error as Error).name === 'TimeoutError'
          ? 'no respondió a tiempo'
          : 'no respondió',
      )
    }
    if (response.status >= 300 && response.status < 400) {
      throw new RunnerUnreachableError(`respondió con una redirección (HTTP ${response.status})`)
    }
    if (response.status < 200 || response.status >= 300) {
      throw new RunnerUnreachableError(`respondió HTTP ${response.status}`)
    }
    return response
  }
}
