/**
 * Cifra los secretos de las fuentes de webhook antes de guardarlos en la base: AES-256-GCM con
 * una clave propia del runner, `hooks.key` en `IA_FLOW_HOME` (nunca en el repo). La clave se crea
 * la primera vez con permisos 600; si ya existe con otros permisos, se los corrige. Sin la clave,
 * la base sola no revela ningún secreto.
 */
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

export interface SecretBox {
  seal(plain: string): string
  open(sealed: string): string
}

/** La clave de `path`, creada si falta (32 bytes al azar, permisos 600). */
export function loadKey(path: string): Buffer {
  if (!existsSync(path)) {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
    writeFileSync(path, randomBytes(32), { mode: 0o600, flag: 'wx' })
  }
  if ((statSync(path).mode & 0o077) !== 0) chmodSync(path, 0o600)
  const key = readFileSync(path)
  if (key.length !== 32) throw new Error(`${path}: la clave tiene que tener 32 bytes`)
  return key
}

/** La caja de los secretos de la base en `databasePath`: con la clave `hooks.key` a su lado (en
 *  `IA_FLOW_HOME`), o, con una base `:memory:`, una clave al azar que muere con el proceso. */
export function secretBoxFor(databasePath: string): SecretBox {
  return aesGcmBox(
    databasePath === ':memory:'
      ? randomBytes(32)
      : loadKey(join(dirname(databasePath), 'hooks.key')),
  )
}

/** `iv.tag.cifrado`, en base64url. */
export function aesGcmBox(key: Buffer): SecretBox {
  return {
    seal(plain) {
      const iv = randomBytes(12)
      const cipher = createCipheriv('aes-256-gcm', key, iv)
      const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
      return [iv, cipher.getAuthTag(), data].map((part) => part.toString('base64url')).join('.')
    },
    open(sealed) {
      const [iv, tag, data] = sealed.split('.').map((part) => Buffer.from(part, 'base64url'))
      if (!iv || !tag || !data) throw new Error('secreto cifrado ilegible')
      const decipher = createDecipheriv('aes-256-gcm', key, iv)
      decipher.setAuthTag(tag)
      return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8')
    },
  }
}
