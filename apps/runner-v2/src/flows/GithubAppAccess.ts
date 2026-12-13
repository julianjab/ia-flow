/**
 * Lo que la página de config necesita de la GitHub App `ia-flow`: cambiar el `code` del login por
 * un token de usuario, ver en qué instalaciones puede entrar esa persona (y si las administra), y
 * leer de una instalación sus repos y sus Projects con sus columnas.
 *
 * El token de usuario sólo dice QUIÉN es; lo de la instalación se lee con el token de la App, así
 * el catálogo es lo que la instalación ve y no lo que ve la persona.
 */

import { GithubAppAuth } from '@ia-flow/github-auth'
import type { AppInstallation, AppToken, FlowProject } from '@ia-flow/shared'
import { projectColumns } from './flowCatalog.js'

const API = 'https://api.github.com'
const PER_PAGE = 100
/** Tope de páginas por lista: 1000 repos o instalaciones alcanzan para una prueba y no cuelgan. */
const MAX_PAGES = 10

export interface GithubAppCredentials {
  appId: string
  clientId: string
  clientSecret: string
  privateKey: string
}

export class GithubAppError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message)
  }
}

interface RawInstallation {
  id: number
  account: { login: string; type: string } | null
}

const PROJECTS_QUERY = `query($login: String!) {
  organization(login: $login) {
    projectsV2(first: 30, orderBy: { field: UPDATED_AT, direction: DESC }) {
      nodes {
        number title closed
        field(name: "Status") { ... on ProjectV2SingleSelectField { options { name } } }
      }
    }
  }
}`

interface ProjectsData {
  organization: {
    projectsV2: {
      nodes: Array<{
        number: number
        title: string
        closed: boolean
        field: { options?: Array<{ name: string }> } | null
      }>
    }
  } | null
}

export class GithubAppAccess {
  private readonly installs = new Map<number, GithubAppAuth>()

  /** El client id de la App: público, arma el login en la web. */
  get clientId(): string {
    return this.credentials.clientId
  }

  constructor(
    private readonly credentials: GithubAppCredentials,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  /** El `code` del callback de GitHub, a cambio del token de usuario y su login. */
  async exchange(code: string, redirectUri: string): Promise<AppToken> {
    const res = await this.fetchImpl('https://github.com/login/oauth/access_token', {
      method: 'POST',
      headers: { accept: 'application/json', 'content-type': 'application/json' },
      body: JSON.stringify({
        client_id: this.credentials.clientId,
        client_secret: this.credentials.clientSecret,
        code,
        redirect_uri: redirectUri,
      }),
    })
    const body = (await res.json().catch(() => ({}))) as Record<string, unknown>
    if (!res.ok || typeof body.access_token !== 'string') {
      const why = typeof body.error_description === 'string' ? body.error_description : res.status
      throw new GithubAppError(401, `GitHub no aceptó el login: ${why}`)
    }
    return {
      access_token: body.access_token,
      ...(typeof body.expires_in === 'number' ? { expires_in: body.expires_in } : {}),
      ...(typeof body.refresh_token === 'string' ? { refresh_token: body.refresh_token } : {}),
      login: await this.login(body.access_token),
    }
  }

  async login(userToken: string): Promise<string> {
    const user = (await this.get('/user', userToken)) as { login: string }
    return user.login
  }

  /** Las instalaciones de esta App en las que la persona puede entrar, y cuáles administra. */
  async installations(
    userToken: string,
  ): Promise<{ login: string; installations: AppInstallation[] }> {
    const login = await this.login(userToken)
    const raw = await this.pages<RawInstallation>('/user/installations', userToken, 'installations')
    const installations = await Promise.all(
      raw.flatMap((install) => {
        if (!install.account) return []
        const account = install.account.login
        const type = install.account.type === 'Organization' ? 'Organization' : 'User'
        return [
          this.administers(userToken, login, account, type).then(
            (can_admin): AppInstallation => ({
              id: install.id,
              account,
              account_type: type,
              can_admin,
            }),
          ),
        ]
      }),
    )
    return { login, installations }
  }

  /** La instalación, si la persona puede entrar; si no, 404 (no se dice que existe). */
  async installation(userToken: string, id: number): Promise<AppInstallation> {
    const found = (await this.installations(userToken)).installations.find((i) => i.id === id)
    if (!found) throw new GithubAppError(404, 'Esa instalación no existe o no tienes acceso')
    return found
  }

  /** Los repos que la instalación ve (`owner/repo`). */
  async repos(installationId: number): Promise<string[]> {
    const token = await this.installationToken(installationId)
    const repos = await this.pages<{ full_name: string }>(
      '/installation/repositories',
      token,
      'repositories',
    )
    return repos.map((repo) => repo.full_name)
  }

  /** Si el repo tiene algún workflow de Actions: sin CI, el flujo de desarrollo esperaría un CI
   *  que nunca llega (T69). */
  async hasCi(installationId: number, repo: string): Promise<boolean> {
    const token = await this.installationToken(installationId)
    const found = (await this.get(`/repos/${repo}/actions/workflows?per_page=1`, token)) as {
      total_count?: number
    }
    return (found.total_count ?? 0) > 0
  }

  /** Los Projects v2 abiertos de una organización, con las columnas de su campo Status. */
  async projects(installationId: number, org: string): Promise<FlowProject[]> {
    const token = await this.installationToken(installationId)
    const res = await this.fetchImpl(`${API}/graphql`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ query: PROJECTS_QUERY, variables: { login: org } }),
    })
    const body = (await res.json()) as { data?: ProjectsData }
    const nodes = body.data?.organization?.projectsV2.nodes ?? []
    return nodes
      .filter((project) => !project.closed && project.field?.options?.length)
      .map((project) => ({
        owner: org,
        number: project.number,
        title: project.title,
        columns: projectColumns((project.field?.options ?? []).map((option) => option.name)),
      }))
  }

  private async administers(
    userToken: string,
    login: string,
    account: string,
    type: 'Organization' | 'User',
  ): Promise<boolean> {
    if (type === 'User') return account.toLowerCase() === login.toLowerCase()
    try {
      const membership = (await this.get(`/user/memberships/orgs/${account}`, userToken)) as {
        state: string
        role: string
      }
      return membership.state === 'active' && membership.role === 'admin'
    } catch {
      return false
    }
  }

  private installationToken(installationId: number): Promise<string> {
    let auth = this.installs.get(installationId)
    if (!auth) {
      auth = new GithubAppAuth({
        appId: this.credentials.appId,
        installationId: String(installationId),
        privateKey: this.credentials.privateKey,
        fetchImpl: this.fetchImpl,
      })
      this.installs.set(installationId, auth)
    }
    return auth.getToken()
  }

  private async get(path: string, token: string): Promise<unknown> {
    const res = await this.fetchImpl(`${API}${path}`, {
      headers: {
        authorization: `Bearer ${token}`,
        accept: 'application/vnd.github+json',
        'x-github-api-version': '2022-11-28',
      },
    })
    if (res.status === 401)
      throw new GithubAppError(401, 'El login de GitHub venció: entra de nuevo')
    if (!res.ok) throw new GithubAppError(res.status, `GitHub respondió ${res.status} a ${path}`)
    return res.json()
  }

  private async pages<T>(path: string, token: string, key: string): Promise<T[]> {
    const all: T[] = []
    for (let page = 1; page <= MAX_PAGES; page++) {
      const sep = path.includes('?') ? '&' : '?'
      const body = (await this.get(
        `${path}${sep}per_page=${PER_PAGE}&page=${page}`,
        token,
      )) as Record<string, T[]>
      const items = body[key] ?? []
      all.push(...items)
      if (items.length < PER_PAGE) break
    }
    return all
  }
}
