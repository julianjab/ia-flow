/**
 * La clave con que el runner firma los botones de sus propuestas en Slack (`ProposalSigner`).
 *
 * De `IA_FLOW_SLACK_ACTION_KEY` (32 bytes en base64: `openssl rand -base64 32`) si el deploy la
 * pasa —varias réplicas tienen que compartirla—; si no, una generada la primera vez en
 * `IA_FLOW_HOME/slack-proposals.key`, sólo legible por el dueño (0600). Cambiarla (o borrar el
 * archivo) hace que las propuestas pendientes ya no verifiquen: vencen, no se ejecutan con otra
 * clave. Ni la clave ni su contenido salen en un error o un log.
 */

import { randomBytes } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

export const SLACK_ACTION_KEY_ENV = 'IA_FLOW_SLACK_ACTION_KEY'
export const SLACK_ACTION_KEY_FILE = 'slack-proposals.key'
const KEY_BYTES = 32

function decode(raw: string, where: string): Buffer {
  const key = Buffer.from(raw.trim(), 'base64')
  if (key.length !== KEY_BYTES) {
    throw new Error(`${where}: tiene que ser una clave de ${KEY_BYTES} bytes en base64`)
  }
  return key
}

/** La clave de las propuestas: la del ambiente o la del archivo de `home` (creada si falta). */
export function loadSlackProposalKey(
  env: Record<string, string | undefined>,
  home: string,
): Buffer {
  const fromEnv = env[SLACK_ACTION_KEY_ENV]?.trim()
  if (fromEnv) return decode(fromEnv, SLACK_ACTION_KEY_ENV)
  const path = join(home, SLACK_ACTION_KEY_FILE)
  if (existsSync(path)) {
    // Un archivo que otros pueden leer se corrige: la clave firma lo que el runner ejecuta.
    if ((statSync(path).mode & 0o077) !== 0) chmodSync(path, 0o600)
    return decode(readFileSync(path, 'utf8'), SLACK_ACTION_KEY_FILE)
  }
  mkdirSync(dirname(path), { recursive: true })
  const key = randomBytes(KEY_BYTES)
  try {
    writeFileSync(path, key.toString('base64'), { mode: 0o600, flag: 'wx' })
  } catch (err) {
    // Otro proceso la creó entre que se miró y se escribió: vale la suya, no la de este.
    if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err
    return decode(readFileSync(path, 'utf8'), SLACK_ACTION_KEY_FILE)
  }
  return key
}
