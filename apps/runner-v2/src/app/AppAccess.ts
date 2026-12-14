/**
 * Quién puede qué en una instalación de la App (T180 B3). El operador del runner
 * (`x-ia-flow-token`) puede todo. Una persona (`x-github-token`) ve las instalaciones de la App que
 * GitHub le lista (`/user/installations`) y administra las suyas o las de una organización de la que
 * es admin (`can_admin`). Lo que sabe de cada token se recuerda un rato (`ttlMs`), sin timers: se
 * valida al leer. Con lo mismo y por el mismo rato, los repos que ve en cada instalación
 * (`visibleRepos`: qué muestras de eventos le llegan, T213).
 */
import { createHash } from 'node:crypto'
import { type ApiRequest, HttpError } from '../http/ApiRouter.js'
import {
  type GithubInstallation,
  type GithubUser,
  type GithubUserPort,
  TokenRejectedError,
} from './GithubUserApi.js'

/** Lo que se cachea por token. */
const DEFAULT_TTL_MS = 60_000

export type AccessNeed = 'read' | 'admin'

export interface PersonInstallation extends Pick<GithubInstallation, 'id' | 'account'> {
  canAdmin: boolean
}

/** Lo que el runner sabe de quien manda un `x-github-token`. */
export interface AppSession {
  user: GithubUser
  installations: PersonInstallation[]
}

/** Quién pidió: el operador del runner, o una persona con su token y su instalación. */
export type AppActor =
  | { kind: 'operator' }
  | { kind: 'person'; token: string; user: GithubUser; installation: PersonInstallation }

/**
 * Si quien entró administra la instalación: una cuenta `User` sólo si es la suya; una
 * `Organization`, si es admin activo de ella (`orgAdmin`).
 */
export function canAdmin(
  account: GithubInstallation['account'],
  login: string,
  orgAdmin: boolean,
): boolean {
  if (account.type === 'User') return account.login.toLowerCase() === login.toLowerCase()
  return orgAdmin
}

/** Un error de GitHub al preguntar por una persona: su token no sirve (401) o GitHub falló (502). */
export function githubFailure(error: unknown): HttpError {
  if (error instanceof HttpError) return error
  if (error instanceof TokenRejectedError) return new HttpError(401, error.message)
  return new HttpError(502, `GitHub: ${(error as Error).message}`)
}

export interface AppAccessOptions {
  github: GithubUserPort
  /** El slug de la App: si GitHub lista instalaciones de otras Apps (un token de OAuth App), sólo
   *  quedan las de esta. */
  slug?: string
  ttlMs?: number
  now?: () => number
}

const digest = (token: string) => createHash('sha256').update(token).digest('hex')

/** Lo que se recuerda de un token: la sesión y, al pedirlos, los repos que ve por instalación. */
interface CachedToken {
  at: number
  session: Promise<AppSession>
  repos: Map<number, Promise<ReadonlySet<string>>>
}

export class AppAccess {
  private readonly sessions = new Map<string, CachedToken>()
  private readonly ttlMs: number
  private readonly now: () => number

  constructor(private readonly options: AppAccessOptions) {
    this.ttlMs = options.ttlMs ?? DEFAULT_TTL_MS
    this.now = options.now ?? Date.now
  }

  /** Quién es el dueño del token y qué instalaciones de la App ve, con `canAdmin`. */
  session(token: string): Promise<AppSession> {
    const key = digest(token)
    const now = this.now()
    const cached = this.sessions.get(key)
    if (cached && now - cached.at < this.ttlMs) return cached.session
    this.prune(now)
    const session = this.load(token).catch((error: unknown) => {
      this.sessions.delete(key)
      throw githubFailure(error)
    })
    this.sessions.set(key, { at: now, session, repos: new Map() })
    return session
  }

  /**
   * Los repos de la instalación que ve quien pidió (`owner/repo` en minúsculas); `undefined` para
   * el operador (ve todo). Se recuerdan junto con la sesión del token y vencen con ella.
   */
  async visibleRepos(actor: AppActor): Promise<ReadonlySet<string> | undefined> {
    if (actor.kind === 'operator') return undefined
    const { token, installation } = actor
    await this.session(token)
    const entry = this.sessions.get(digest(token))
    const cached = entry?.repos.get(installation.id)
    if (cached) return cached
    const repos = this.options.github
      .repos(token, installation.id)
      .then((list) => new Set(list.map((repo) => repo.fullName.toLowerCase())))
      .catch((error: unknown) => {
        entry?.repos.delete(installation.id)
        throw githubFailure(error)
      })
    entry?.repos.set(installation.id, repos)
    return repos
  }

  /**
   * El único punto de acceso a `/api/app/installations/:i/…`. Sin token, 401; una instalación que
   * la persona no ve, 404 (sin revelar que existe); `admin` sin `can_admin`, 403.
   */
  async authorize(req: ApiRequest, installationId: number, need: AccessNeed): Promise<AppActor> {
    if (req.operator) return { kind: 'operator' }
    const token = personToken(req)
    const { user, installations } = await this.session(token)
    const installation = installations.find((candidate) => candidate.id === installationId)
    if (!installation) throw new HttpError(404, `la instalación ${installationId} no existe`)
    if (need === 'admin' && !installation.canAdmin) {
      throw new HttpError(403, `${user.login} no administra la instalación ${installationId}`)
    }
    return { kind: 'person', token, user, installation }
  }

  private async load(token: string): Promise<AppSession> {
    const github = this.options.github
    const [user, all] = await Promise.all([github.user(token), github.installations(token)])
    const slug = this.options.slug
    const mine = slug ? all.filter((item) => !item.appSlug || item.appSlug === slug) : all
    // Una pregunta por organización, aunque tenga más de una instalación.
    const orgs = [
      ...new Set(
        mine.filter((item) => item.account.type === 'Organization').map((i) => i.account.login),
      ),
    ]
    const admins = new Map(
      await Promise.all(
        orgs.map(async (org) => [org, await github.isOrgAdmin(token, org, user.login)] as const),
      ),
    )
    return {
      user,
      installations: mine.map((item) => ({
        id: item.id,
        account: item.account,
        canAdmin: canAdmin(item.account, user.login, admins.get(item.account.login) ?? false),
      })),
    }
  }

  /** Suelta las entradas vencidas: el mapa no crece con tokens que ya no vuelven. */
  private prune(now: number): void {
    for (const [key, entry] of this.sessions) {
      if (now - entry.at >= this.ttlMs) this.sessions.delete(key)
    }
  }
}

/** El `x-github-token` de quien pide; sin él, 401. */
export function personToken(req: ApiRequest): string {
  const token = req.header('x-github-token')?.trim()
  if (!token) throw new HttpError(401, 'falta x-github-token (o el token del runner)')
  return token
}
