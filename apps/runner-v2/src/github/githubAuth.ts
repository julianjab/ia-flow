/**
 * La identidad de GitHub del runner, desde `IA_FLOW_GITHUB_*` (lo que `applyRunnerEnv` dejó en el
 * env): la App si están los tres datos, si no el broker (un runner propio: `app.ownInstallation` +
 * `app.sharedRunnerUrl` de runner.yaml + `IA_FLOW_APP_FORWARD_SECRET`), si no `GITHUB_TOKEN`, si no
 * `gh auth token`. `IA_FLOW_GITHUB_AUTH_MODE` fuerza uno (`github-app`, `broker`, `static`,
 * `gh-cli`). Se verifica ANTES de montar nada: un runner que no puede hablar con GitHub no arranca.
 */
import { execFileSync } from 'node:child_process'
import { createHash, createPublicKey } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { GithubAppAuth, type GithubAuth, GithubTokenAuth } from '@ia-flow/github-auth'
import { BrokeredInstallationAuth } from './BrokeredInstallationAuth.js'

export interface ResolvedGithubAuth {
  auth: GithubAuth
  mode: string
  /** Con la App: qué App, qué instalación y qué PEM (con su fingerprint). */
  detail?: string
  /** Con la App: lo que hace falta para pedir el token de otra instalación
   *  (`InstallationClients`). La clave queda en memoria: nunca se loguea ni sale por la API. */
  app?: { appId: string; installationId: number; privateKey: string }
  /** La instalación de esta identidad, si es de una sola: la del broker (un runner propio). Sus
   *  proyectos de la App actúan con `auth`, no con un token pedido aparte. */
  installationId?: number
}

/** Lo de `app:` de runner.yaml que hace de un runner el propio de una instalación. */
export interface BrokerConfig {
  ownInstallation?: number
  sharedRunnerUrl?: string
}

export interface ResolveGithubAuthOptions {
  /** `app:` de runner.yaml (el broker). */
  broker?: BrokerConfig
  /** El `fetch` del broker (tests). */
  fetchImpl?: typeof fetch
}

function expandHome(path: string): string {
  return path.startsWith('~') ? path.replace('~', homedir()) : path
}

/** El fingerprint que GitHub muestra en la App (Settings → Private keys): SHA256 de la clave
 *  pública en DER, en base64. Sirve para confirmar que el PEM local es de ESA App. */
function pemFingerprint(privateKey: string): string {
  const der = createPublicKey(privateKey).export({ type: 'spki', format: 'der' })
  return `SHA256:${createHash('sha256').update(der).digest('base64')}`
}

/** Los datos del broker, si están los tres. */
function brokerData(env: NodeJS.ProcessEnv, broker: BrokerConfig | undefined) {
  const secret = env.IA_FLOW_APP_FORWARD_SECRET?.trim()
  const installationId = broker?.ownInstallation
  const sharedRunnerUrl = broker?.sharedRunnerUrl
  return installationId !== undefined && sharedRunnerUrl && secret
    ? { installationId, sharedRunnerUrl, secret }
    : undefined
}

export async function resolveGithubAuth(
  env = process.env,
  options: ResolveGithubAuthOptions = {},
): Promise<ResolvedGithubAuth> {
  const mode = env.IA_FLOW_GITHUB_AUTH_MODE ?? 'auto'
  const appId = env.IA_FLOW_GITHUB_APP_ID
  const installationId = env.IA_FLOW_GITHUB_APP_INSTALLATION_ID
  const pemPath = env.IA_FLOW_GITHUB_APP_PRIVATE_KEY_PATH

  const app = async () => {
    if (!appId || !installationId || !pemPath) {
      throw new Error(
        'github.mode=github-app pero falta appId, installationId o la ruta del PEM (IA_FLOW_GITHUB_APP_*)',
      )
    }
    let privateKey: string
    try {
      privateKey = await readFile(expandHome(pemPath), 'utf-8')
    } catch {
      throw new Error(
        `No se pudo leer el PEM en '${pemPath}' — apuntalo con IA_FLOW_GITHUB_APP_PRIVATE_KEY_PATH`,
      )
    }
    const detail = `appId ${appId}, installation ${installationId}, PEM ${pemPath} (${pemFingerprint(privateKey)})`
    return {
      auth: new GithubAppAuth({ appId, installationId, privateKey }),
      detail,
      app: { appId, installationId: Number(installationId), privateKey },
    }
  }
  const broker = brokerData(env, options.broker)
  const brokered = (): Omit<ResolvedGithubAuth, 'mode'> => {
    if (!broker) {
      throw new Error(
        'github.mode=broker pero falta app.ownInstallation, app.sharedRunnerUrl (runner.yaml) o IA_FLOW_APP_FORWARD_SECRET',
      )
    }
    const auth = new BrokeredInstallationAuth({
      ...broker,
      allowLoopback: env.IA_FLOW_APP_ALLOW_LOOPBACK_RUNNERS?.trim() === '1',
      ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
    })
    return {
      auth,
      detail: `runner propio de la instalación ${broker.installationId}, token del compartido ${new URL(broker.sharedRunnerUrl).origin}`,
      installationId: broker.installationId,
    }
  }
  const staticToken = () => {
    if (!env.GITHUB_TOKEN) throw new Error('github.mode=static pero GITHUB_TOKEN no está seteado')
    return new GithubTokenAuth(env.GITHUB_TOKEN)
  }
  const ghCli = () =>
    new GithubTokenAuth(execFileSync('gh', ['auth', 'token'], { encoding: 'utf-8' }).trim())

  switch (mode) {
    case 'github-app':
      return { ...(await app()), mode }
    case 'broker':
      return { ...brokered(), mode }
    case 'static':
      return { auth: staticToken(), mode }
    case 'gh-cli':
      return { auth: ghCli(), mode }
    default:
      if (appId && installationId && pemPath) return { ...(await app()), mode: 'auto→github-app' }
      if (broker) return { ...brokered(), mode: 'auto→broker' }
      if (env.GITHUB_TOKEN) return { auth: staticToken(), mode: 'auto→static' }
      return { auth: ghCli(), mode: 'auto→gh-cli' }
  }
}

/** Pide un token para confirmar la identidad; si falla, explica qué mirar. */
export async function verifyGithubAuth(resolved: ResolvedGithubAuth): Promise<void> {
  try {
    await resolved.auth.getToken()
  } catch (err) {
    const pem = resolved.app
      ? `\n  "could not be decoded" = GitHub no pudo verificar el JWT con la clave pública de esa App: el PEM es de otra App o fue revocado. Compará el fingerprint con el de la App en GitHub (Settings → Developer settings → GitHub Apps → la App → Private keys).`
      : ''
    const hint = resolved.detail ? `\n  ${resolved.detail}${pem}` : ''
    throw new Error(
      `GitHub: no se pudo obtener un token (${resolved.mode}): ${(err as Error).message}${hint}`,
    )
  }
}
