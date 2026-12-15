/**
 * Un secreto cifrado en reposo (T220): AES-256-GCM, un IV aleatorio por valor y un AAD que ata el
 * valor a su fila (`app_runners:<installation>`): un secreto copiado a otra fila no descifra. Se
 * guarda como `v1:<keyId>:<iv>:<tag>:<cifrado>` (base64url); `keyId` son los primeros 8 hex del
 * sha256 de la clave, así una fila dice con qué clave se cifró sin revelarla.
 *
 * La clave nunca vive en la base ni en el repo: llega de quien arma el runner (`main.ts`, desde
 * `IA_FLOW_APP_SECRETS_KEY`). La anterior (`…_PREVIOUS`) sólo descifra: rotar es arrancar con las
 * dos, y lo cifrado con la anterior se recifra con la actual (`stale`). Puro, sin I/O.
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'

const VERSION = 'v1'
const KEY_BYTES = 32
const IV_BYTES = 12

export interface SecretSealer {
  /** `plain` cifrado con la clave actual, atado a `aad`. */
  seal(plain: string, aad: string): string
  /** El secreto de `sealed`, con la clave que dice su `keyId`; tira si no cierra con `aad`. */
  open(sealed: string, aad: string): string
  /** Si `stored` hay que (re)cifrarlo: está en claro, o cifrado con otra clave que la actual. */
  stale(stored: string): boolean
}

/** El id de una clave: los primeros 8 hex de su sha256. */
export const keyIdOf = (key: Buffer): string =>
  createHash('sha256').update(key).digest('hex').slice(0, 8)

/** `raw` (base64 o base64url) como clave de 32 bytes; si no, tira nombrando `name`, nunca el valor. */
export function secretsKey(raw: string, name: string): Buffer {
  const key = Buffer.from(raw.trim(), 'base64')
  if (key.length !== KEY_BYTES) {
    throw new Error(
      `${name}: tiene que ser una clave de ${KEY_BYTES} bytes en base64 (openssl rand -base64 32)`,
    )
  }
  return key
}

const isSealed = (stored: string) => stored.startsWith(`${VERSION}:`)

export function aesGcmSealer(keys: { current: Buffer; previous?: Buffer }): SecretSealer {
  const currentId = keyIdOf(keys.current)
  const byId = new Map<string, Buffer>([[currentId, keys.current]])
  if (keys.previous) byId.set(keyIdOf(keys.previous), keys.previous)

  return {
    seal(plain, aad) {
      const iv = randomBytes(IV_BYTES)
      const cipher = createCipheriv('aes-256-gcm', keys.current, iv).setAAD(Buffer.from(aad))
      const sealed = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
      const parts = [iv, cipher.getAuthTag(), sealed].map((part) => part.toString('base64url'))
      return [VERSION, currentId, ...parts].join(':')
    },

    open(sealed, aad) {
      const [version, keyId = '', iv = '', tag = '', data = ''] = sealed.split(':')
      if (version !== VERSION) throw new Error('el secreto no está cifrado')
      const key = byId.get(keyId)
      if (!key) throw new Error(`el secreto está cifrado con una clave que no está (${keyId})`)
      try {
        const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'))
          .setAAD(Buffer.from(aad))
          .setAuthTag(Buffer.from(tag, 'base64url'))
        return Buffer.concat([
          decipher.update(Buffer.from(data, 'base64url')),
          decipher.final(),
        ]).toString('utf8')
      } catch {
        throw new Error(`el secreto no descifra con la clave ${keyId}: alterado o de otra fila`)
      }
    },

    stale(stored) {
      return !isSealed(stored) || stored.split(':')[1] !== currentId
    },
  }
}
