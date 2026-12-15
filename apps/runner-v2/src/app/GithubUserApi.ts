/**
 * GitHub visto por una persona de la App (T180 B3): canjear el `code` del OAuth por su token y, con
 * ese token, quién es, qué instalaciones de la App ve, si administra una organización y qué repos
 * de una instalación ve. El runner nunca guarda el token: lo recibe en cada request.
 */

const ACCESS_TOKEN_URL = 'https://github.com/login/oauth/access_token'
const API = 'https://api.github.com'
const PER_PAGE = 100
/** Tope de páginas de un listado: 10 000 instalaciones o repos. */
const MAX_PAGES = 100

/** El OAuth de personas de la App: sin esto no se canjea ningún `code`. */
export interface AppLoginConfig {
  clientId: string
  clientSecret: string
  /** El slug de la GitHub App (link para instalarla; filtra `/user/installations`). */
  slug?: string
}

export interface GithubUser {
  login: string
}

export interface GithubInstallation {
  id: number
  account: { login: string; type: 'User' | 'Organization' }
  appSlug?: string
}

export interface GithubRepo {
  id: number
  fullName: string
}

/** El token de la persona, sin el `refresh_token` (no sale del runner). */
export interface GithubUserToken {
  accessToken: string
  tokenType: string
  scope?: string
}

/** GitHub rechazó el `code` (vencido, ya usado o de otra App). */
export class CodeRejectedError extends Error {}

/** GitHub rechazó el token de la persona (401): vencido o revocado. */
export class TokenRejectedError extends Error {}

/** Lo que la App le pregunta a GitHub en nombre de una persona. */
export interface GithubUserPort {
  exchangeCode(code: string): Promise<GithubUserToken>
  user(token: string): Promise<GithubUser>
  installations(token: string): Promise<GithubInstallation[]>
  isOrgAdmin(token: string, org: string, login: string): Promise<boolean>
  repos(token: string, installationId: number): Promise<GithubRepo[]>
}

export interface GithubUserApiOptions {
  /** Sin esto, `exchangeCode` falla: el login no está configurado. */
  login?: Pick<AppLoginConfig, 'clientId' | 'clientSecret'>
  fetchImpl?: typeof fetch
}

/** Una membresía de `/user/memberships/orgs/{org}` que administra la organización. */
export const isActiveAdmin = (membership: { role?: unknown; state?: unknown }): boolean =>
  membership.role === 'admin' && membership.state === 'active'

const accountType = (type: unknown): 'User' | 'Organization' =>
  type === 'Organization' ? 'Organization' : 'User'

export class GithubUserApi implements GithubUserPort {
  private readonly fetchImpl: typeof fetch

  constructor(private readonly options: GithubUserApiOptions = {}) {
    this.fetchImpl = options.fetchImpl ?? fetch
  }

  async exchangeCode(code: string): Promise<GithubUserToken> {
    const login = this.options.login
    if (!login) throw new Error('el login de la App no está configurado')
    const res = await this.fetchImpl(ACCESS_TOKEN_URL, {
      method: 'POST',
      headers: { accept: 'application/json', 'content-type': 'application/json' },
      body: JSON.stringify({ client_id: login.clientId, client_secret: login.clientSecret, code }),
    })
    if (!res.ok) throw new Error(`GitHub ${ACCESS_TOKEN_URL} → ${res.status}`)
    // Un `code` inválido vuelve 200 con `error` (`bad_verification_code`).
    const body = (await res.json()) as Record<string, unknown>
    if (typeof body.access_token !== 'string') {
      throw new CodeRejectedError(
        String(body.error_description ?? body.error ?? 'GitHub no devolvió el token'),
      )
    }
    return {
      accessToken: body.access_token,
      tokenType: typeof body.token_type === 'string' ? body.token_type : 'bearer',
      ...(typeof body.scope === 'string' ? { scope: body.scope } : {}),
    }
  }

  async user(token: string): Promise<GithubUser> {
    const body = (await this.get(token, '/user')) as { login?: unknown }
    if (typeof body.login !== 'string') throw new Error('GitHub no devolvió el login del token')
    return { login: body.login }
  }

  async installations(token: string): Promise<GithubInstallation[]> {
    const items = await this.paged(token, '/user/installations', 'installations')
    return items.map((raw) => {
      const item = raw as {
        id: number
        account?: { login?: string; type?: string }
        app_slug?: string
      }
      return {
        id: item.id,
        account: { login: item.account?.login ?? '', type: accountType(item.account?.type) },
        ...(item.app_slug ? { appSlug: item.app_slug } : {}),
      }
    })
  }

  /** `false` también si GitHub no la muestra (403/404): no es miembro o el token no puede verla. */
  async isOrgAdmin(token: string, org: string, _login: string): Promise<boolean> {
    const res = await this.request(token, `/user/memberships/orgs/${encodeURIComponent(org)}`)
    if (res.status === 403 || res.status === 404) return false
    await this.ensureOk(res, '/user/memberships/orgs')
    return isActiveAdmin((await res.json()) as { role?: unknown; state?: unknown })
  }

  async repos(token: string, installationId: number): Promise<GithubRepo[]> {
    const items = await this.paged(
      token,
      `/user/installations/${installationId}/repositories`,
      'repositories',
    )
    return items.map((raw) => {
      const item = raw as { id: number; full_name: string }
      return { id: item.id, fullName: item.full_name }
    })
  }

  private request(token: string, path: string): Promise<Response> {
    return this.fetchImpl(`${API}${path}`, {
      headers: {
        authorization: `Bearer ${token}`,
        accept: 'application/vnd.github+json',
        'x-github-api-version': '2022-11-28',
      },
    })
  }

  private async ensureOk(res: Response, path: string): Promise<void> {
    if (res.status === 401) throw new TokenRejectedError('el token de GitHub no sirve (401)')
    if (!res.ok) throw new Error(`GitHub ${path} → ${res.status}`)
  }

  private async get(token: string, path: string): Promise<unknown> {
    const res = await this.request(token, path)
    await this.ensureOk(res, path)
    return res.json()
  }

  /** Todas las páginas de un listado `{ total_count, <key>: [...] }`. */
  private async paged(token: string, path: string, key: string): Promise<unknown[]> {
    const all: unknown[] = []
    for (let page = 1; page <= MAX_PAGES; page++) {
      const body = (await this.get(token, `${path}?per_page=${PER_PAGE}&page=${page}`)) as Record<
        string,
        unknown
      >
      const items = Array.isArray(body[key]) ? (body[key] as unknown[]) : []
      all.push(...items)
      const total = typeof body.total_count === 'number' ? body.total_count : all.length
      if (items.length < PER_PAGE || all.length >= total) break
    }
    return all
  }
}
