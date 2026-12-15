/**
 * El acceso de personas a la App (`packages/shared/src/app.ts` es su contrato):
 *
 *   GET  /api/app/info                         la App: client id, slug, si hay login (sin auth)
 *   POST /api/app/auth/token                   el `code` del OAuth → el token (sin auth)
 *   GET  /api/app/installations                las instalaciones de quien entró (`x-github-token`)
 *   GET  /api/app/installations/:i/repos       sus repos, con `flow` (`x-github-token`)
 *
 * `info` dice además la instalación que atiende un runner propio (`serves_installation`), y
 * `installations`, el runner de cada una: el propio registrado (`own: true`) o este.
 *
 * Son rutas públicas del router: cada una se autentica sola.
 */
import {
  type AppInfo,
  type AppInstallations,
  type AppRepos,
  type AppToken,
  AppTokenRequestSchema,
} from '@ia-flow/shared'
import { type ApiRequest, type ApiRouter, HttpError } from '../http/ApiRouter.js'
import { type AppAccess, githubFailure, personToken } from './AppAccess.js'
import { type AppScope, repoKey } from './AppScope.js'
import { type AppLoginConfig, CodeRejectedError, type GithubUserPort } from './GithubUserApi.js'

/** Lo que el acceso necesita de la App de este runner. */
export interface AppAccessApi {
  access: AppAccess
  github: GithubUserPort
  /** El OAuth de personas (`IA_FLOW_APP_CLIENT_ID` y `_SECRET`). Sin esto, no hay login. */
  login?: Pick<AppLoginConfig, 'clientId' | 'slug'>
  /** La URL con la que la web le habla a este runner (`app.publicUrl` de runner.yaml). */
  publicUrl?: string
  /** Los ámbitos con flujo de una instalación. */
  scopes: { list(installationId: number): AppScope[] }
  /** Un runner propio: la instalación que atiende (`app.ownInstallation`), en `info`. */
  ownInstallation?: number
  /** Los runners propios registrados en este (el compartido): su URL va en `installations`. */
  runners?: { of(installationId: number): { url: string } | undefined }
}

/** Si un repo corre un flujo: el ámbito propio, o un Project con flujo que lo lista. */
export function hasFlow(scopes: AppScope[], fullName: string): boolean {
  const key = repoKey(fullName)
  return scopes.some((scope) => scope.repos.some((repo) => repoKey(repo) === key))
}

export function appAccessApi(
  router: ApiRouter,
  appOf: () => AppAccessApi,
  installationOf: (req: ApiRequest) => number,
): void {
  router.get(
    '/api/app/info',
    async (): Promise<AppInfo> => {
      const { login, ownInstallation } = appOf()
      return {
        client_id: login?.clientId ?? null,
        ...(login?.slug ? { slug: login.slug } : {}),
        login_available: login !== undefined,
        ...(ownInstallation !== undefined ? { serves_installation: ownInstallation } : {}),
      }
    },
    { public: true },
  )

  router.post(
    '/api/app/auth/token',
    async (req): Promise<AppToken> => {
      const app = appOf()
      if (!app.login) throw new HttpError(503, 'el login de la App no está configurado')
      const parsed = AppTokenRequestSchema.safeParse(await req.json())
      if (!parsed.success) throw new HttpError(400, `body inválido: ${String(parsed.error)}`)
      try {
        const token = await app.github.exchangeCode(parsed.data.code)
        return {
          access_token: token.accessToken,
          token_type: token.tokenType,
          ...(token.scope !== undefined ? { scope: token.scope } : {}),
        }
      } catch (error) {
        if (error instanceof CodeRejectedError) throw new HttpError(401, error.message)
        throw githubFailure(error)
      }
    },
    { public: true },
  )

  // Todas las instalaciones de la App que la persona ve: el runner compartido atiende a cualquiera
  // (prender el flujo de una que todavía no tiene ámbitos es justo lo que se hace desde acá).
  router.get(
    '/api/app/installations',
    async (req): Promise<AppInstallations> => {
      const app = appOf()
      const { installations } = await app.access.session(personToken(req))
      const shared = { url: app.publicUrl ?? null, own: false }
      const runnerOf = (id: number) => {
        const own = app.runners?.of(id)
        return own ? { url: own.url, own: true } : shared
      }
      return {
        installations: installations.map((installation) => ({
          id: installation.id,
          account: installation.account,
          can_admin: installation.canAdmin,
          runner: runnerOf(installation.id),
        })),
      }
    },
    { public: true },
  )

  // Los repos que la persona ve de la instalación. Los Projects v2 sin flujo no se listan todavía.
  router.get(
    '/api/app/installations/:installation/repos',
    async (req): Promise<AppRepos> => {
      const app = appOf()
      const installationId = installationOf(req)
      await app.access.authorize(req, installationId, 'read')
      // El operador también necesita un token de persona: GitHub lista los repos que ella ve.
      const token = personToken(req)
      const scopes = app.scopes.list(installationId)
      try {
        const repos = await app.github.repos(token, installationId)
        return {
          repos: repos.map((repo) => ({
            id: repo.id,
            full_name: repo.fullName,
            flow: hasFlow(scopes, repo.fullName),
          })),
        }
      } catch (error) {
        throw githubFailure(error)
      }
    },
    { public: true },
  )
}
