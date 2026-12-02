/**
 * Los dos tokens que usa pulse-iaflow, y de dónde salen. Ninguno se loguea, se guarda en la
 * carpeta del plugin ni viaja por un socket de pulse-term: viven en memoria y van sólo en las
 * cabeceras de los pedidos al runner.
 *
 * - El del runner (`x-ia-flow-token`): `IA_FLOW_API_TOKEN`, si no `~/.config/ia-flow/token`, si no el
 *   Llavero (`security find-generic-password -s ia-flow -w`).
 * - El de GitHub de Julián (`x-github-token`, para que una acción quede a su nombre): `gh auth token`,
 *   sólo al correr una acción.
 */
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

/** Corre un programa y devuelve su salida; inyectable para los tests (sin Llavero ni gh reales). */
export type Exec = (argv: string[]) => Promise<{ code: number; stdout: string }>

export const exec: Exec = async (argv) => {
  try {
    const proc = Bun.spawn(argv, { stdout: 'pipe', stderr: 'ignore', stdin: 'ignore' })
    const stdout = await new Response(proc.stdout).text()
    return { code: await proc.exited, stdout }
  } catch {
    return { code: 127, stdout: '' }
  }
}

export const TOKEN_FILE = join(homedir(), '.config', 'ia-flow', 'token')
export const KEYCHAIN = ['security', 'find-generic-password', '-s', 'ia-flow', '-w']

export class TokenError extends Error {
  readonly code = 'no_token'
}

/** El token del runner, de la primera fuente que lo tenga. */
export async function runnerToken(
  opts: { env?: NodeJS.ProcessEnv; file?: string; run?: Exec } = {},
): Promise<string> {
  const env = opts.env ?? process.env
  const fromEnv = env.IA_FLOW_API_TOKEN?.trim()
  if (fromEnv) return fromEnv
  const file = opts.file ?? TOKEN_FILE
  if (existsSync(file)) {
    const fromFile = readFileSync(file, 'utf8').trim()
    if (fromFile) return fromFile
  }
  const out = await (opts.run ?? exec)(KEYCHAIN)
  const fromKeychain = out.code === 0 ? out.stdout.trim() : ''
  if (fromKeychain) return fromKeychain
  throw new TokenError(
    `falta el token del runner: exporta IA_FLOW_API_TOKEN, guárdalo en ${file} (0600) o en el Llavero (security add-generic-password -s ia-flow -a "$USER" -w)`,
  )
}

/** El token de `gh` de Julián, para firmar una acción. */
export async function githubToken(run: Exec = exec): Promise<string> {
  const out = await run(['gh', 'auth', 'token'])
  const token = out.code === 0 ? out.stdout.trim() : ''
  if (!token) throw new TokenError('no pude sacar tu token de GitHub (`gh auth token`)')
  return token
}
