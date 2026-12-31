/**
 * Los dos tokens que usa pulse-iaflow, y de dónde salen. Ninguno se loguea, se guarda en la
 * carpeta del plugin ni viaja por un socket de pulse-term: viven en memoria y van sólo en las
 * cabeceras de los pedidos al runner.
 *
 * - El del runner (`x-ia-flow-token`): `IA_FLOW_API_TOKEN`, si no `~/.config/ia-flow/token`, si no el
 *   Llavero (`security find-generic-password -s ia-flow -w`).
 *   Nunca de un `.env`: bun carga el del cwd por su cuenta y el de ia-flow trae uno viejo (un 401
 *   en pulse-term T686), así que el lanzador, el shebang y el daemon suelto corren con
 *   `--no-env-file`. El daemon loguea de qué fuente salió (`TokenSource`), nunca el valor.
 * - El de GitHub de Julián (`x-github-token`, para que una acción quede a su nombre): `gh auth token`,
 *   sólo al correr una acción.
 */
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

/** Corre un programa y devuelve su salida; inyectable para los tests (sin Llavero ni gh reales). */
export type Exec = (argv: string[], timeoutMs?: number) => Promise<{ code: number; stdout: string }>

/** Cuánto se espera a `gh`: sin red puede no terminar nunca. */
export const GH_TIMEOUT_MS = 20_000

/** Con `timeoutMs`, lo corta y sale con 124. */
export const exec: Exec = async (argv, timeoutMs) => {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    // `env` a mano: sin él, Bun busca el programa en el PATH con que arrancó, no en el de ahora (`userPath`)
    const proc = Bun.spawn(argv, {
      env: process.env,
      stdout: 'pipe',
      stderr: 'ignore',
      stdin: 'ignore',
    })
    const done = (async () => {
      const stdout = await new Response(proc.stdout).text()
      return { code: await proc.exited, stdout }
    })()
    if (!timeoutMs) return await done
    // no se espera a que termine: un hijo suyo puede dejar la salida abierta
    const late = new Promise<{ code: number; stdout: string }>((resolve) => {
      timer = setTimeout(() => {
        proc.kill('SIGKILL')
        resolve({ code: 124, stdout: '' })
      }, timeoutMs)
    })
    return await Promise.race([done, late])
  } catch {
    return { code: 127, stdout: '' }
  } finally {
    clearTimeout(timer)
  }
}

export const TOKEN_FILE = join(homedir(), '.config', 'ia-flow', 'token')
export const KEYCHAIN = ['security', 'find-generic-password', '-s', 'ia-flow', '-w']

/**
 * Cómo se dice cada fuente en el log y en `self status`. Va al final de la línea del log: `redact`
 * tapa lo que sigue a «token».
 */
export const SOURCE_TEXT: Record<TokenSource, string> = {
  env: 'la variable IA_FLOW_API_TOKEN',
  file: TOKEN_FILE.replace(homedir(), '~'),
  keychain: 'el Llavero (servicio ia-flow)',
}

export class TokenError extends Error {
  readonly code = 'no_token'
}

/** De dónde salió el token del runner (lo que se puede loguear). */
export type TokenSource = 'env' | 'file' | 'keychain'

type TokenOpts = { env?: NodeJS.ProcessEnv; file?: string; run?: Exec }

/** El token del runner, de la primera fuente que lo tenga. */
export async function runnerToken(opts: TokenOpts = {}): Promise<string> {
  return (await runnerTokenFrom(opts)).token
}

/** El token del runner y de qué fuente salió. */
export async function runnerTokenFrom(
  opts: TokenOpts = {},
): Promise<{ token: string; source: TokenSource }> {
  const env = opts.env ?? process.env
  const fromEnv = env.IA_FLOW_API_TOKEN?.trim()
  if (fromEnv) return { token: fromEnv, source: 'env' }
  const file = opts.file ?? TOKEN_FILE
  if (existsSync(file)) {
    const fromFile = readFileSync(file, 'utf8').trim()
    if (fromFile) return { token: fromFile, source: 'file' }
  }
  const out = await (opts.run ?? exec)(KEYCHAIN)
  const fromKeychain = out.code === 0 ? out.stdout.trim() : ''
  if (fromKeychain) return { token: fromKeychain, source: 'keychain' }
  throw new TokenError(
    `falta el token del runner: exporta IA_FLOW_API_TOKEN, guárdalo en ${file} (0600) o en el Llavero (security add-generic-password -s ia-flow -a "$USER" -w)`,
  )
}

/** El token de `gh` de Julián, para firmar una acción. */
export async function githubToken(run: Exec = exec): Promise<string> {
  const out = await run(['gh', 'auth', 'token'], GH_TIMEOUT_MS)
  const token = out.code === 0 ? out.stdout.trim() : ''
  if (!token) throw new TokenError('no pude sacar tu token de GitHub (`gh auth token`)')
  return token
}
