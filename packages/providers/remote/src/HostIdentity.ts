import { createHash } from 'node:crypto'

/**
 * Quién es un host que se presenta con su propio token de GitHub (`Authorization: GitHub <token>`)
 * en vez del bearer compartido de hosts. El runner lo verifica contra GitHub y, si la persona es
 * de las orgs/equipos que el deploy acepta, le amarra el nombre a su login: nadie más puede
 * suscribirse con ese nombre, y sacarla de la org le saca el host.
 *
 * El token sólo se usa para preguntarle a GitHub quién es (`GET /user`) y si es miembro: no se
 * guarda (el cache es por su hash), no se reenvía a nadie y no aparece en errores ni logs. Tiene que
 * ser un token con `read:user` y `read:org` y nada más (`X-OAuth-Scopes`): uno con `repo` u otro
 * scope de escritura se rechaza, y uno que no declara scopes (fine-grained, de una App) también —
 * no hay cómo saber qué puede.
 */
export interface HostIdentity {
  verify(token: string): Promise<IdentityCheck>
}

export type IdentityCheck =
  | { ok: true; login: string }
  /** `401`: el token no es válido. `403`: es válido pero la persona no entra. `503`: no se pudo
   *  verificar (GitHub no responde): falla cerrado. */
  | { ok: false; status: 401 | 403 | 503; reason: string; login?: string }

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
/** Cuánto vale un rechazo definitivo (401/403): no gastar el límite de GitHub de la IP del runner
 *  con el mismo token malo. Un 503 no se cachea. */
const NEGATIVE_TTL_MS = 60_000
/** Los únicos scopes que acepta: con eso alcanza para saber quién es y de qué org. */
export const HOST_TOKEN_SCOPES = ['read:org', 'read:user']

/** Un login tal como se compara: GitHub no distingue mayúsculas. */
export function normalizeLogin(login: string): string {
  return login.trim().toLowerCase()
}

class Unverifiable extends Error {}

export class GithubHostIdentity implements HostIdentity {
  private readonly cache = new Map<string, { login: string; until: number }>()
  private readonly rejected = new Map<
    string,
    { check: Extract<IdentityCheck, { ok: false }>; until: number }
  >()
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
    const rejected = this.rejected.get(key)
    if (rejected && rejected.until > this.now()) return rejected.check
    // Vencida o nueva: se verifica de nuevo. Si GitHub no responde, no se reusa la vieja.
    this.cache.delete(key)
    this.rejected.delete(key)
    try {
      const check = await this.check(token)
      // El TTL cuenta desde que terminó la verificación, no desde que empezó.
      if (check.ok) this.cache.set(key, { login: check.login, until: this.now() + this.ttlMs })
      else this.rejected.set(key, { check, until: this.now() + NEGATIVE_TTL_MS })
      return check
    } catch (error) {
      if (error instanceof Unverifiable) {
        return { ok: false, status: 503, reason: `no pude verificar con GitHub: ${error.message}` }
      }
      throw error
    }
  }

  private async check(token: string): Promise<IdentityCheck> {
    const res = await this.get('/user', token)
    if (res.status === 401) return { ok: false, status: 401, reason: 'GitHub rechazó el token' }
    if (!res.ok) throw new Unverifiable(`GET /user → ${res.status}`)
    const body = (await json(res)) as { login?: unknown }
    if (typeof body.login !== 'string' || !body.login) throw new Unverifiable('GET /user sin login')
    const login = normalizeLogin(body.login)
    const scopes = res.headers.get('x-oauth-scopes')
    const extra = scopes === null ? undefined : scopesBeyond(scopes)
    if (extra === undefined || extra.length > 0) {
      return {
        ok: false,
        status: 403,
        login,
        reason:
          extra === undefined
            ? `el token de ${login} no declara sus scopes: hace falta uno con sólo ${HOST_TOKEN_SCOPES.join(' y ')}`
            : `el token de ${login} tiene scopes de más (${extra.join(', ')}): sólo ${HOST_TOKEN_SCOPES.join(' y ')}`,
      }
    }
    const denied = this.admit(login)
    if (!denied.ok) return denied
    if (!(await this.member(token, login))) {
      return {
        ok: false,
        status: 403,
        login,
        reason: `${login} no es de las orgs/equipos del runner`,
      }
    }
    return { ok: true, login }
  }

  private admit(login: string): IdentityCheck {
    if (this.deny.has(login)) {
      return { ok: false, status: 403, login, reason: `${login} está en deny` }
    }
    return { ok: true, login }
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

  /** `true` miembro activo; `false` no lo es (404/403, o pendiente); GitHub caído o limitado,
   *  `Unverifiable`. */
  private async active(path: string, token: string): Promise<boolean> {
    const res = await this.get(path, token)
    if (res.status === 404 || res.status === 403) return false
    if (!res.ok) throw new Unverifiable(`GET ${path} → ${res.status}`)
    const body = (await json(res)) as { state?: unknown }
    return body.state === 'active'
  }

  private async get(path: string, token: string): Promise<Response> {
    let res: Response
    try {
      res = await this.fetchImpl(`${this.apiUrl}${path}`, {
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
    // Un 403/429 por límite (primario o secundario) no dice nada de la persona: no se puede
    // verificar, y eso es un 503 que no la saca.
    if ((res.status === 403 || res.status === 429) && rateLimited(res)) {
      throw new Unverifiable(`GET ${path}: límite de GitHub`)
    }
    return res
  }
}

function rateLimited(res: Response): boolean {
  return (
    res.status === 429 ||
    res.headers.has('retry-after') ||
    res.headers.get('x-ratelimit-remaining') === '0'
  )
}

/** Un 200 que no es JSON es GitHub raro, no un "no": no se puede verificar. */
async function json(res: Response): Promise<unknown> {
  try {
    return await res.json()
  } catch {
    throw new Unverifiable('respuesta de GitHub que no es JSON')
  }
}

/** Los scopes de `X-OAuth-Scopes` que pasan de los permitidos. */
function scopesBeyond(header: string): string[] {
  return header
    .split(',')
    .map((scope) => scope.trim())
    .filter((scope) => scope && !HOST_TOKEN_SCOPES.includes(scope))
}
