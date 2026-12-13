/**
 * `/api/app/*`: la página de config de la GitHub App. No usa el token del runner (las rutas son
 * públicas para el router): quien entra se identifica con su login de GitHub en `x-github-token`,
 * ve las instalaciones de la App a las que tiene acceso y edita los flujos de las que administra.
 * Los flujos de cada instalación van en su propio ámbito (`installation:<id>`).
 */
import {
  type AppInfo,
  type AppInstallationsResponse,
  type AppToken,
  AppTokenRequestSchema,
  type FlowCatalog,
  FlowInputSchema,
  type FlowsResponse,
} from '@ia-flow/shared'
import { type ApiRequest, type ApiRouter, HttpError } from '../http/ApiRouter.js'
import { ANTHROPIC_PROVIDER } from '../providers/providers.js'
import type { FlowStore } from './FlowStore.js'
import { buildFlowCatalog } from './flowCatalog.js'
import { loadsAlone } from './flowsApi.js'
import { type GithubAppAccess, GithubAppError } from './GithubAppAccess.js'
import { validateFlow } from './validateFlow.js'

/** Cuánto vale el catálogo de una instalación: guardar valida contra él sin volver a GitHub. */
const CATALOG_TTL_MS = 60_000

export interface AppFlowsApiOptions {
  access: Pick<
    GithubAppAccess,
    'clientId' | 'exchange' | 'installations' | 'installation' | 'repos' | 'projects'
  >
  /** Los flujos de un ámbito. */
  flowsIn: (scope: string) => FlowStore
  log: (line: string) => void
  now?: () => number
}

const PUBLIC = { public: true }

export function userToken(req: ApiRequest): string {
  const token = req.header('x-github-token')
  if (!token) throw new HttpError(401, 'Entra con GitHub para ver tus instalaciones')
  return token
}

/** Un error de GitHub con su status; lo demás sigue como 500. */
export async function github<T>(call: () => Promise<T>): Promise<T> {
  try {
    return await call()
  } catch (err) {
    if (err instanceof GithubAppError) throw new HttpError(err.status, err.message)
    throw err
  }
}

export function installationId(req: ApiRequest): number {
  const id = Number(req.params.installation)
  if (!Number.isInteger(id) || id <= 0) throw new HttpError(400, 'instalación inválida')
  return id
}

export function registerAppFlowRoutes(router: ApiRouter, options: AppFlowsApiOptions): void {
  const { access } = options
  const now = options.now ?? Date.now
  const catalogs = new Map<number, { at: number; catalog: Promise<FlowCatalog> }>()

  const catalogOf = (id: number, account: string, type: string) => {
    const cached = catalogs.get(id)
    if (cached && now() - cached.at < CATALOG_TTL_MS) return cached.catalog
    const catalog = (async () =>
      buildFlowCatalog({
        repos: await access.repos(id),
        projects: type === 'Organization' ? await access.projects(id, account) : [],
        providers: [ANTHROPIC_PROVIDER],
      }))()
    catalog.catch(() => catalogs.delete(id))
    catalogs.set(id, { at: now(), catalog })
    return catalog
  }

  /** La instalación y sus flujos; `admin` exige poder editarla. */
  const open = async (req: ApiRequest, admin: boolean) => {
    const id = installationId(req)
    const installation = await github(() => access.installation(userToken(req), id))
    if (admin && !installation.can_admin) {
      throw new HttpError(403, `Sólo un admin de ${installation.account} edita sus flujos`)
    }
    return {
      installation,
      store: options.flowsIn(`installation:${id}`),
      catalog: () => github(() => catalogOf(id, installation.account, installation.account_type)),
    }
  }

  const checked = async (
    req: ApiRequest,
    opened: Awaited<ReturnType<typeof open>>,
    id?: string,
  ) => {
    const parsed = FlowInputSchema.safeParse(await req.json())
    if (!parsed.success) throw new HttpError(400, `body inválido: ${String(parsed.error)}`)
    const catalog = await opened.catalog()
    const problems = validateFlow(parsed.data, {
      catalog,
      others: opened.store.list().filter((flow) => flow.id !== id),
    })
    if (!problems.length) problems.push(...loadsAlone(parsed.data, catalog))
    if (problems.length) throw new HttpError(422, problems.join(' · '))
    return parsed.data
  }

  router.get(
    '/api/app/info',
    async (): Promise<AppInfo> => ({ client_id: access.clientId }),
    PUBLIC,
  )

  router.post(
    '/api/app/auth/token',
    async (req): Promise<AppToken> => {
      const parsed = AppTokenRequestSchema.safeParse(await req.json())
      if (!parsed.success) throw new HttpError(400, 'falta el code o el redirect_uri')
      const token = await github(() => access.exchange(parsed.data.code, parsed.data.redirect_uri))
      options.log(`app: entró ${token.login}`)
      return token
    },
    PUBLIC,
  )

  router.get(
    '/api/app/installations',
    async (req): Promise<AppInstallationsResponse> =>
      github(() => access.installations(userToken(req))),
    PUBLIC,
  )

  router.get(
    '/api/app/installations/:installation/flows',
    async (req): Promise<FlowsResponse> => {
      const opened = await open(req, false)
      return { flows: opened.store.list(), catalog: await opened.catalog() }
    },
    PUBLIC,
  )

  router.post(
    '/api/app/installations/:installation/flows',
    async (req) => {
      const opened = await open(req, true)
      const flow = opened.store.create(await checked(req, opened))
      options.log(`app: ${opened.installation.account} creó el flujo «${flow.name}»`)
      return flow
    },
    PUBLIC,
  )

  router.post(
    '/api/app/installations/:installation/flows/:id',
    async (req) => {
      const opened = await open(req, true)
      const id = req.params.id as string
      if (!opened.store.get(id)) throw new HttpError(404, 'Ese flujo no existe')
      const flow = opened.store.update(id, await checked(req, opened, id))
      if (!flow) throw new HttpError(404, 'Ese flujo no existe')
      options.log(`app: ${opened.installation.account} guardó el flujo «${flow.name}»`)
      return flow
    },
    PUBLIC,
  )

  router.delete(
    '/api/app/installations/:installation/flows/:id',
    async (req) => {
      const opened = await open(req, true)
      if (!opened.store.remove(req.params.id as string)) {
        throw new HttpError(404, 'Ese flujo no existe')
      }
      return { ok: true }
    },
    PUBLIC,
  )
}
