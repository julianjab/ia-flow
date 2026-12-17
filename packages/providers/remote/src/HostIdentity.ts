import { createHash } from 'node:crypto'

/**
 * Quién es un host que se presenta con su propio token de GitHub (`Authorization: GitHub <token>`)
 * en vez del bearer compartido de hosts. El runner lo verifica contra GitHub y, si la persona es
 * de las orgs/equipos que el deploy acepta, le amarra el nombre a su login: nadie más puede
 * suscribirse con ese nombre, y sacarla de la org le saca el host.
 *
 * El token sólo se usa para preguntarle a GitHub quién es (`GET /user`) y si es miembro: no se
 * guarda (el cache es por su hash), no se reenvía a nadie y no aparece en errores ni logs. Scopes
 * mínimos: `read:user` y `read:org`; nada de `repo`.
 */
export interface HostIdentity {
  verify(token: string): Promise<IdentityCheck>
}

export type IdentityCheck =
  | { ok: true; login: string }
  /** `401`: el token no es válido. `403`: es válido pero la persona no entra. `503`: no se pudo
   *  verificar (GitHub no responde): falla cerrado. */
  | { ok: false; status: 401 | 403 | 503; reason: string }

export interface GithubHostIdentityOptions {
  /** Basta con ser miembro activo de una. */
  orgs?: string[]
  /** `org/slug`: basta con ser miembro activo de uno. Con `orgs` y `teams`, hacen falta las dos. */
  teams?: string[]
  /** Logins que no entran aunque sean de la org. */
  deny?: string[]
  /** Cuánto vale una verificación positiva. Default y tope: 5 min. */
  ttlMs?: number
  /** Default: `https://api.github.com`. */
  apiUrl?: string
  /** Cuánto espera a GitHub por request. Default: 10 s. */
  timeoutMs?: number
  fetchImpl?: typeof fetch
  now?: () => number
}

export const MAX_IDENTITY_TTL_MS = 5 * 60_000
const DEFAULT_TIMEOUT_MS = 10_000

/** Un login tal como se compara: GitHub no distingue mayúsculas. */
export function normalizeLogin(login: string): string {
  return login.trim().toLowerCase()
}

class Unverifiable extends Error {}

export class GithubHostIdentity implements HostIdentity {
  private readonly cache = new Map<string, { login: string; until: number }>()
  private readonly orgs: string[]
  private readonly teams: Array<{ org: string; slug: string }>
  private readonly deny: Set<string>
  private readonly ttlMs: number
  private readonly apiUrl: string
  private readonly fetchImpl: typeof fetch
  private readonly now: () => number

  constructor(private readonly options: GithubHostIdentityOptions) {
    this.orgs = (options.orgs ?? []).map(normalizeLogin)
    this.teams = (options.teams ?? []).map((team) => {
      const [org, slug, ...rest] = team.split('/')
      if (!org || !slug || rest.length > 0) {
        throw new Error(`hosts.github.teams: "${team}" no es org/slug`)
      }
      return { org: normalizeLogin(org), slug: slug.trim().toLowerCase() }
    })
    // Sin orgs ni equipos entraría cualquier cuenta de GitHub.
    if (this.orgs.length === 0 && this.teams.length === 0) {
      throw new Error('hosts.github necesita al menos una org o un equipo')
    }
    this.deny = new Set((options.deny ?? []).map(normalizeLogin))
    this.ttlMs = Math.min(options.ttlMs ?? MAX_IDENTITY_TTL_MS, MAX_IDENTITY_TTL_MS)
    this.apiUrl = (options.apiUrl ?? 'https://api.github.com').replace(/\/+$/, '')
    this.fetchImpl = options.fetchImpl ?? fetch
    this.now = options.now ?? Date.now
  }

  async verify(token: string): Promise<IdentityCheck> {
    if (!token) return { ok: false, status: 401, reason: 'falta el token de GitHub' }
    const key = createHash('sha256').update(token).digest('hex')
    const cached = this.cache.get(key)
    if (cached && cached.until > this.now()) return this.admit(cached.login)
    // Vencida o nueva: se verifica de nuevo. Si GitHub no responde, no se reusa la vieja.
    this.cache.delete(key)
    try {
      const login = await this.login(token)
      if (!login) return { ok: false, status: 401, reason: 'GitHub rechazó el token' }
      const denied = this.admit(login)
      if (!denied.ok) return denied
      if (!(await this.member(token, login))) {
        return { ok: false, status: 403, reason: `${login} no es de las orgs/equipos del runner` }
      }
      this.cache.set(key, { login, until: this.now() + this.ttlMs })
      return { ok: true, login }
    } catch (error) {
      if (error instanceof Unverifiable) {
        return { ok: false, status: 503, reason: `no pude verificar con GitHub: ${error.message}` }
      }
      throw error
    }
  }

  private admit(login: string): IdentityCheck {
    if (this.deny.has(login)) return { ok: false, status: 403, reason: `${login} está en deny` }
    return { ok: true, login }
  }

  private async login(token: string): Promise<string | undefined> {
    const res = await this.get('/user', token)
    if (res.status === 401) return undefined
    if (!res.ok) throw new Unverifiable(`GET /user → ${res.status}`)
    const body = (await res.json().catch(() => ({}))) as { login?: unknown }
    if (typeof body.login !== 'string' || !body.login) throw new Unverifiable('GET /user sin login')
    return normalizeLogin(body.login)
  }

  private async member(token: string, login: string): Promise<boolean> {
    const inOrg =
      this.orgs.length === 0 ||
      (await this.any(this.orgs, (org) => this.active(`/user/memberships/orgs/${org}`, token)))
    if (!inOrg) return false
    return (
      this.teams.length === 0 ||
      this.any(this.teams, ({ org, slug }) =>
        this.active(`/orgs/${org}/teams/${slug}/memberships/${login}`, token),
      )
    )
  }

  private async any<T>(items: T[], check: (item: T) => Promise<boolean>): Promise<boolean> {
    for (const item of items) if (await check(item)) return true
    return false
  }

  /** `true` miembro activo; `false` no lo es (404/403, o pendiente); GitHub caído, `Unverifiable`. */
  private async active(path: string, token: string): Promise<boolean> {
    const res = await this.get(path, token)
    if (res.status === 404 || res.status === 403) return false
    if (!res.ok) throw new Unverifiable(`GET ${path} → ${res.status}`)
    const body = (await res.json().catch(() => ({}))) as { state?: unknown }
    return body.state === 'active'
  }

  private async get(path: string, token: string): Promise<Response> {
    try {
      return await this.fetchImpl(`${this.apiUrl}${path}`, {
        headers: {
          accept: 'application/vnd.github+json',
          authorization: `Bearer ${token}`,
          'x-github-api-version': '2022-11-28',
        },
        signal: AbortSignal.timeout(this.options.timeoutMs ?? DEFAULT_TIMEOUT_MS),
      })
    } catch (error) {
      // El mensaje de fetch no trae el header, pero tampoco hace falta: sólo el motivo.
      throw new Unverifiable((error as Error).name || 'error de red')
    }
  }
}
