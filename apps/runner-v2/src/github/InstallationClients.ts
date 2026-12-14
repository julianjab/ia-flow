/**
 * Un cliente de GitHub por instalación de la App: el runner compartido actúa en cada ámbito con el
 * token de SU instalación, no con el de la del runner. La identidad del runner
 * (`IA_FLOW_GITHUB_APP_INSTALLATION_ID`, un token estático o `gh`) es la instalación por defecto: un
 * proyecto del YAML (sin `installationId`) y uno de la instalación del runner usan exactamente el
 * cliente de siempre.
 *
 * Con la App, cada instalación tiene su `GithubAppAuth` (que cachea el token hasta que vence) y su
 * `GithubClient`, armados a pedido y reusados. Sin la App no se puede pedir el token de otra
 * instalación: su cliente existe (un ámbito se monta igual) pero cada request falla con un error
 * que lo dice.
 */
import { GithubClient } from '@ia-flow/github-api'
import { GithubAppAuth, type GithubAuth, type InstallationToken } from '@ia-flow/github-auth'

/** El puerto: qué cliente y qué credencial de git usa una instalación. */
export interface InstallationClients {
  /** El cliente de `installationId`; sin instalación (o la del runner), el de siempre. */
  clientFor(installationId?: number): GithubClient
  /** La credencial de los `git` de red del workspace para `installationId`. */
  credentialFor(installationId?: number): () => Promise<string>
  /** El token de `installationId` con su vencimiento (el de GitHub, el cacheado si le quedan más
   *  de 5 min): lo que el compartido le emite al runner propio de esa instalación (B7b). Sin la
   *  App, `NotAnAppError`. */
  tokenFor(installationId: number): Promise<InstallationToken>
}

/** Este runner no es una GitHub App: no puede emitir el token de una instalación. */
export class NotAnAppError extends Error {
  constructor() {
    super('el runner no es una GitHub App (token estático o gh): no emite tokens de instalación')
  }
}

/** La App del runner: con esto se pide el token de cualquier instalación. */
export interface AppCredentials {
  appId: string
  /** El PEM, tal cual se leyó del disco: nunca se guarda ni se loguea. */
  privateKey: string
}

export interface InstallationClientsOptions {
  /** La identidad del runner: su cliente, su auth y, si es la App, su instalación. */
  runner: { client: GithubClient; auth: GithubAuth; installationId?: number }
  /** Sin esto (token estático, `gh`), sólo la instalación del runner. */
  app?: AppCredentials
  /** Para el token y para la API (tests). */
  fetchImpl?: typeof fetch
}

/** Un auth que no puede dar token: el de otra instalación sin la App. */
function refusingAuth(installationId: number): GithubAuth {
  return {
    getToken: () =>
      Promise.reject(
        new Error(
          `GitHub: el runner no es una GitHub App (token estático o gh): no puede actuar en la instalación ${installationId}`,
        ),
      ),
  }
}

export function installationClients(options: InstallationClientsOptions): InstallationClients {
  const { runner, app, fetchImpl } = options
  const byInstallation = new Map<
    number,
    { client: GithubClient; auth: GithubAuth; appAuth?: GithubAppAuth }
  >()

  const appAuthOf = (installationId: number) =>
    app
      ? new GithubAppAuth({
          appId: app.appId,
          installationId: String(installationId),
          privateKey: app.privateKey,
          ...(fetchImpl ? { fetchImpl } : {}),
        })
      : undefined
  const entryFor = (installationId: number) => {
    let entry = byInstallation.get(installationId)
    if (!entry) {
      const appAuth = appAuthOf(installationId)
      const auth: GithubAuth = appAuth ?? refusingAuth(installationId)
      entry = {
        auth,
        client: new GithubClient({ auth, ...(fetchImpl ? { fetchImpl } : {}) }),
        ...(appAuth ? { appAuth } : {}),
      }
      byInstallation.set(installationId, entry)
    }
    return entry
  }
  const isRunner = (installationId?: number) =>
    installationId === undefined || installationId === runner.installationId

  return {
    clientFor: (installationId) =>
      isRunner(installationId) ? runner.client : entryFor(installationId as number).client,
    credentialFor: (installationId) => {
      const auth = isRunner(installationId) ? runner.auth : entryFor(installationId as number).auth
      return () => auth.getToken()
    },
    tokenFor: (installationId) => {
      if (!app) return Promise.reject(new NotAnAppError())
      // La del runner, con su propio auth si sabe decir cuándo vence (la App de siempre).
      const own = isRunner(installationId) && runner.auth instanceof GithubAppAuth
      const auth = own ? (runner.auth as GithubAppAuth) : entryFor(installationId).appAuth
      return (auth as GithubAppAuth).getInstallationToken()
    },
  }
}

/** De qué instalación es `owner/repo` (`ProjectRegistry.installationOf`); ninguna, la del runner. */
export type InstallationOfRepo = (owner: string, repo: string) => number | undefined

/** Si un repo sin instalación se puede tocar con la identidad del runner
 *  (`ProjectRegistry.runsAsRunner`). */
export type RunsAsRunner = (owner: string, repo: string) => boolean

/** Lo mismo que `InstallationClients`, para quien sabe el repo y no el proyecto. */
export interface RepoClients {
  /** El cliente de la instalación de `owner/repo`. */
  clientFor(owner: string, repo: string): GithubClient
  /** El token de los `git` de red de `repo`: el de su instalación; sin instalación, el del runner
   *  sólo si `runsAsRunner` lo deja, y si no ninguno (el git sale sin credencial). Sin repo, el
   *  del runner. Lo pide cada operación del workspace (`githubToken` de `@ia-flow/workspace`). */
  credentialFor(repo?: { owner: string; repo: string }): Promise<string | undefined>
}

/** Un cliente fijo (tests, un host remoto con una sola identidad) o el de cada repo
 *  (`MountedRunner.githubForRepo`): lo que recibe quien lee un repo sin pasar por un proyecto. */
export type GithubOfRepo<C> = C | ((owner: string, repo: string) => C)

/** El cliente de `owner/repo` según `source`. */
export function githubOf<C>(source: GithubOfRepo<C>, owner: string, repo: string): C {
  return typeof source === 'function'
    ? (source as (owner: string, repo: string) => C)(owner, repo)
    : source
}

/** Del repo a su instalación, en cada llamada (los ámbitos entran y salen en vivo). */
export function repoClients(
  clients: InstallationClients,
  installationOf: InstallationOfRepo,
  runsAsRunner: RunsAsRunner = () => true,
): RepoClients {
  return {
    clientFor: (owner, repo) => clients.clientFor(installationOf(owner, repo)),
    credentialFor: async (repo) => {
      if (!repo) return clients.credentialFor(undefined)()
      const installationId = installationOf(repo.owner, repo.repo)
      if (installationId !== undefined) return clients.credentialFor(installationId)()
      // El token del runner llega a sus repos: no se lo damos a un repo de una cuenta ajena.
      return runsAsRunner(repo.owner, repo.repo) ? clients.credentialFor(undefined)() : undefined
    },
  }
}

/** Lo que cambia de los servicios de una action según la instalación de su proyecto. */
interface GithubServices {
  github: GithubClient
  gitCredential: (repo?: { owner: string; repo: string }) => Promise<string | undefined>
}

/**
 * Los servicios de las actions de cada instalación: los de siempre con `github` y `gitCredential`
 * de esa instalación (el resto, igual). Los de una misma instalación son el mismo objeto: su
 * cliente es el mismo que usa su board (`writerFor` lo reconoce).
 */
export function installationServices<S extends GithubServices>(
  services: S,
  clients: InstallationClients,
): (installationId?: number) => S {
  const byInstallation = new Map<number, S>()
  return (installationId) => {
    if (installationId === undefined) return services
    let scoped = byInstallation.get(installationId)
    if (!scoped) {
      const github = clients.clientFor(installationId)
      scoped =
        github === services.github
          ? services
          : // La de su instalación, sea cual sea el repo: un ámbito sólo trabaja sobre los suyos.
            { ...services, github, gitCredential: clients.credentialFor(installationId) }
      byInstallation.set(installationId, scoped)
    }
    return scoped
  }
}
