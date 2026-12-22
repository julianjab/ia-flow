/**
 * La firma del `value` de un botón de una propuesta en Slack. Puro, sin I/O.
 *
 * El `value` es `<id>.<choice>.<mac>`: el id de la fila, la opción y un HMAC-SHA256 truncado que
 * ata los dos a la propuesta guardada —su canal, quién la pidió, el hash de lo que se ejecuta, su
 * vencimiento— y a la clave con que se firmó. Al hacer clic, el MAC se RECALCULA con los datos de
 * la fila, no con nada del sobre: un `value` armado a mano o de otra propuesta no verifica. El MAC
 * ata el HASH guardado: que el `payload_json` de la fila siga dando ese hash lo revisa quien
 * decide el clic (`clickGate`). Con otra clave (rotada o regenerada) tampoco verifica: la
 * propuesta se trata como vencida.
 *
 * Nada del `value` se ejecuta: el id sólo sirve para encontrar la fila.
 */
import { createHash, createHmac, timingSafeEqual } from 'node:crypto'

/** Lo que el MAC ata: los datos de la fila que deciden qué se ejecuta y quién puede. */
export interface ProposalBinding {
  id: string
  choice: string
  channel: string
  /** El usuario de Slack que la pidió. */
  requester: string
  /** `payloadHash` de lo que se ejecuta. */
  payloadHash: string
  /** Vencimiento (epoch ms). */
  expiresAt: number
}

const MAC_BYTES = 16
/** Ids de fila: hex de 32 (128 bits aleatorios). Las opciones: cortas y sin punto. */
const ID_RE = /^[0-9a-f]{32}$/
const CHOICE_RE = /^[a-z0-9_-]{1,32}$/i

/** El sha256 (hex) de `payload` en JSON canónico (claves ordenadas). */
export function payloadHash(payload: unknown): string {
  return createHash('sha256').update(canonicalJson(payload)).digest('hex')
}

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, inner]) => inner !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    return `{${entries.map(([key, inner]) => `${JSON.stringify(key)}:${canonicalJson(inner)}`).join(',')}}`
  }
  return JSON.stringify(value) ?? 'null'
}

export class ProposalSigner {
  /** Identifica la clave sin revelarla (primeros 8 hex de su sha256): se guarda en la fila. */
  readonly keyId: string

  constructor(private readonly key: Buffer) {
    if (key.length < 32) throw new Error('la clave de las propuestas de Slack necesita 32 bytes')
    this.keyId = createHash('sha256').update(key).digest('hex').slice(0, 8)
  }

  private mac(binding: ProposalBinding): Buffer {
    const message = [
      'v1',
      this.keyId,
      binding.id,
      binding.choice,
      binding.channel,
      binding.requester,
      binding.payloadHash,
      String(binding.expiresAt),
    ].join('|')
    return createHmac('sha256', this.key).update(message).digest().subarray(0, MAC_BYTES)
  }

  /** El `value` del botón de `binding.choice`. */
  sign(binding: ProposalBinding): string {
    if (!ID_RE.test(binding.id)) throw new Error('id de propuesta inválido')
    if (!CHOICE_RE.test(binding.choice)) throw new Error('opción de propuesta inválida')
    return `${binding.id}.${binding.choice}.${this.mac(binding).toString('base64url')}`
  }

  /** El id y la opción de un `value`, sin verificar todavía (hace falta la fila): `undefined` si
   *  no tiene la forma. */
  static parse(value: string): { id: string; choice: string; mac: string } | undefined {
    const parts = value.split('.')
    if (parts.length !== 3) return undefined
    const [id, choice, mac] = parts as [string, string, string]
    if (!ID_RE.test(id) || !CHOICE_RE.test(choice) || mac.length === 0) return undefined
    return { id, choice, mac }
  }

  /** Si `mac` es el de `binding` con esta clave, en su forma canónica (base64url sin relleno: una
   *  variante que decodifica a lo mismo no pasa). En tiempo constante. */
  verify(binding: ProposalBinding, mac: string): boolean {
    const expected = Buffer.from(this.mac(binding).toString('base64url'))
    const given = Buffer.from(mac)
    return given.length === expected.length && timingSafeEqual(given, expected)
  }
}
