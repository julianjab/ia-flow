/**
 * Con qué identidad commitean los agentes en el workspace de esta máquina y con qué llave firman.
 * Sale del entorno, no de `runner.yaml`: la llave es un secreto montado en esa máquina, y el runner y
 * cada host (`--host`) tienen la suya.
 *
 *   IA_FLOW_GIT_AUTHOR_NAME   user.name de los clones
 *   IA_FLOW_GIT_AUTHOR_EMAIL  user.email: para que GitHub dé el commit por Verified, un email
 *                             verificado de la cuenta dueña de la llave
 *   IA_FLOW_GIT_SIGNING_KEY   path a una llave SSH privada sin passphrase (firma `gpg.format=ssh`)
 *
 * Sin ninguna, el workspace queda como antes: su identidad por defecto y sin firma propia. Una firma
 * GPG no pasa por acá: la pone la config global de git de la máquina (el entrypoint del pod), que el
 * workspace no pisa; alcanza con que el email de arriba sea el de esa llave.
 */
import { existsSync } from 'node:fs'
import { expandHome } from '../config/runnerHome.js'

export interface GitIdentity {
  gitAuthorName?: string
  gitAuthorEmail?: string
  gitSigningKeyPath?: string
}

type Env = Record<string, string | undefined>

const value = (env: Env, name: string) => env[name]?.trim() || undefined

/** La identidad que pide el entorno, y la línea que la cuenta al arrancar (`warn` si no va a firmar
 *  como se pidió). */
export function gitIdentityFromEnv(
  env: Env = process.env,
  exists: (path: string) => boolean = existsSync,
): { identity: GitIdentity; summary: string; warn: boolean } {
  const name = value(env, 'IA_FLOW_GIT_AUTHOR_NAME')
  const email = value(env, 'IA_FLOW_GIT_AUTHOR_EMAIL')
  const rawKey = value(env, 'IA_FLOW_GIT_SIGNING_KEY')
  const key = rawKey && expandHome(rawKey)
  const identity: GitIdentity = {
    ...(name ? { gitAuthorName: name } : {}),
    ...(email ? { gitAuthorEmail: email } : {}),
    ...(key ? { gitSigningKeyPath: key } : {}),
  }
  if (!name && !email && !key) {
    return {
      identity,
      summary:
        'git: commits con la identidad por defecto del workspace y sin llave propia ' +
        '(IA_FLOW_GIT_AUTHOR_NAME, IA_FLOW_GIT_AUTHOR_EMAIL e IA_FLOW_GIT_SIGNING_KEY para firmarlos)',
      warn: false,
    }
  }
  const who = `${name ?? '<nombre por defecto>'} <${email ?? 'email por defecto'}>`
  if (!key) {
    return {
      identity,
      summary: `git: commits como ${who}, sin IA_FLOW_GIT_SIGNING_KEY: firman sólo si la config global de git lo hace (GPG)`,
      warn: false,
    }
  }
  if (!exists(key)) {
    return {
      identity,
      summary: `git: commits como ${who} SIN FIRMA: IA_FLOW_GIT_SIGNING_KEY=${key} no existe`,
      warn: true,
    }
  }
  if (!email) {
    return {
      identity,
      summary: `git: commits firmados con la llave SSH ${key} pero sin IA_FLOW_GIT_AUTHOR_EMAIL: GitHub no los da por Verified`,
      warn: true,
    }
  }
  return {
    identity,
    summary: `git: commits como ${who}, firmados con la llave SSH ${key}`,
    warn: false,
  }
}
