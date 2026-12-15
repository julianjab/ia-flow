/**
 * La API de los ámbitos de la App (`packages/shared/src/appScopes.ts` es su contrato), bajo
 * `/api/app/installations/:installation/…`:
 *
 *   GET  …/scopes                    los ámbitos con el flujo prendido
 *   POST …/scopes/:kind/:id/flow     prender o apagar el flujo (separar un repo / volver al proyecto)
 *   POST …/pause                     «pausar todo» la instalación
 *   PUT|DELETE …/runner              registrar o quitar su runner propio (`ownRunnerApi.ts`)
 *   POST …/runner/token              el token de la instalación para su runner propio, firmado
 *   …/scopes/:kind/:id/{blocks,…}    los bloques de la fuente de un ámbito (`blocksApi.ts`)
 *   …/scopes/:kind/:id/{events,catalog,dry-run}  probarla en seco (`catalogApi.ts`)
 *
 * Sin la App en este runner (`app:` en runner.yaml), 404. Las rutas son públicas en el router: el
 * acceso pasa por `AppAccess.authorize` (el operador con `x-ia-flow-token`, o una persona con
 * `x-github-token`). El login de personas y sus instalaciones, en `appAccessApi.ts`.
 */
import {
  type AppFlowRequest,
  AppFlowRequestSchema,
  type AppFlowResult,
  AppPauseRequestSchema,
  type AppPauseResult,
  type AppScopeBoard,
  AppScopeKindSchema,
  type AppScopeList,
  type AppScopeSummary,
} from '@ia-flow/shared'
import { type ApiRequest, type ApiRouter, HttpError } from '../http/ApiRouter.js'
import { type AccessNeed, AppAccess, type AppActor } from './AppAccess.js'
import { type AppScope, type ScopeBoard, type ScopeKey, sourceIdOf } from './AppScope.js'
import type { AppScopes } from './AppScopes.js'
import { type AppAccessApi, appAccessApi } from './appAccessApi.js'
import { blocksApi, type ScopeBlocksApi } from './blocksApi.js'
import { catalogApi, type ScopeCatalogApi } from './catalogApi.js'
import { type AppLoginConfig, GithubUserApi } from './GithubUserApi.js'
import { type OwnRunnersApi, ownRunnerApi } from './ownRunnerApi.js'

/** Lo que la API usa de `AppScopes`. */
export type AppScopesApi = Pick<
  AppScopes,
  'list' | 'enable' | 'disable' | 'projectOf' | 'pause' | 'isPaused' | 'templateNames'
>

/** La App de este runner, como la ve su API: sus ámbitos y el acceso de personas. */
export interface AppApi extends AppAccessApi {
  scopes: AppScopesApi
  /** Los bloques de la fuente de cada ámbito (`blocksApi.ts`); sin ellos, sus rutas dan 404. */
  blocks?: ScopeBlocksApi
  /** Probar la fuente de cada ámbito en seco (`catalogApi.ts`); sin él, sus rutas dan 404. */
  catalog?: ScopeCatalogApi
  /** Los runners propios de las instalaciones (`ownRunnerApi.ts`); sin ellos, sus rutas dan 404. */
  runners?: OwnRunnersApi
}

export interface AppApiOptions {
  scopes: AppScopesApi
  blocks?: ScopeBlocksApi
  catalog?: ScopeCatalogApi
  /** El OAuth de personas: sin él, `login_available: false` y `auth/token` 503. */
  login?: AppLoginConfig
  /** `app.publicUrl` de runner.yaml. */
  publicUrl?: string
  /** `app.ownInstallation` de runner.yaml: este es el runner propio de esa instalación. */
  ownInstallation?: number
  /** El registro de runners propios (el compartido). */
  runners?: OwnRunnersApi
  fetchImpl?: typeof fetch
}

/** Arma la App de la API: GitHub para personas y el acceso, con su cache por token. */
export function createAppApi(options: AppApiOptions): AppApi {
  const { login } = options
  const github = new GithubUserApi({
    ...(login ? { login } : {}),
    ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
  })
  return {
    scopes: options.scopes,
    ...(options.blocks ? { blocks: options.blocks } : {}),
    ...(options.catalog ? { catalog: options.catalog } : {}),
    github,
    access: new AppAccess({ github, ...(login?.slug ? { slug: login.slug } : {}) }),
    ...(login
      ? { login: { clientId: login.clientId, ...(login.slug ? { slug: login.slug } : {}) } }
      : {}),
    ...(options.publicUrl ? { publicUrl: options.publicUrl } : {}),
    ...(options.ownInstallation !== undefined ? { ownInstallation: options.ownInstallation } : {}),
    ...(options.runners ? { runners: options.runners } : {}),
  }
}

const BASE = '/api/app/installations/:installation'
const PUBLIC = { public: true }

function installationOf(req: ApiRequest): number {
  const id = Number(req.params.installation)
  if (!Number.isSafeInteger(id) || id <= 0) {
    throw new HttpError(400, `instalación inválida: "${req.params.installation}"`)
  }
  return id
}

function scopeKeyOf(req: ApiRequest, installationId: number): ScopeKey {
  const kind = AppScopeKindSchema.safeParse(req.params.kind)
  if (!kind.success)
    throw new HttpError(400, `ámbito inválido: "${req.params.kind}" (repo|project)`)
  return { installationId, kind: kind.data, id: req.params.id as string }
}

function parseBody<T>(
  schema: { safeParse(input: unknown): { success: boolean; data?: T; error?: unknown } },
  input: unknown,
): T {
  const parsed = schema.safeParse(input)
  if (!parsed.success) throw new HttpError(400, `body inválido: ${String(parsed.error)}`)
  return parsed.data as T
}

/** El board del wire (snake_case) al del ámbito, y al revés. */
const boardIn = (board: AppScopeBoard): ScopeBoard =>
  'number' in board
    ? { ownerKind: board.owner_kind, owner: board.owner, number: board.number }
    : { owner: board.owner, repo: board.repo }

const boardOut = (board: ScopeBoard): AppScopeBoard =>
  'number' in board
    ? { owner_kind: board.ownerKind, owner: board.owner, number: board.number }
    : { owner: board.owner, repo: board.repo }

function summary(app: AppScopesApi, scope: AppScope): AppScopeSummary {
  // Un repo con ámbito propio que un Project con flujo lista: está separado de ese Project.
  const parent = app.projectOf(scope)
  return {
    kind: scope.kind,
    id: scope.id,
    template: scope.template,
    source_id: sourceIdOf(scope),
    board: boardOut(scope.board),
    repos: scope.repos,
    ...(parent ? { separated_from: { kind: 'project', id: parent.id } } : {}),
    paused: app.isPaused(scope.installationId),
  }
}

/** Un error de prender un ámbito (plantilla desconocida, fuente que no arma, config de provider
 *  inválida): lo pedido no se puede hacer así, 422 con el motivo. */
function unprocessable(error: unknown): HttpError {
  return error instanceof HttpError ? error : new HttpError(422, (error as Error).message)
}

/** Apaga el flujo de un ámbito. «Volver al proyecto»: un repo separado archiva su flujo propio y
 *  vuelve al del Project; cualquier otro conserva sus definiciones. */
function disableFlow(scopes: AppScopesApi, key: ScopeKey): AppFlowResult {
  const current = scopes
    .list(key.installationId)
    .find((scope) => scope.kind === key.kind && scope.id === key.id)
  if (!current) throw new HttpError(404, `${sourceIdOf(key)} no tiene el flujo prendido`)
  const returned = scopes.projectOf(current) !== undefined
  scopes.disable(key, { archive: returned })
  return { enabled: false, action: returned ? 'returned' : 'disabled' }
}

/**
 * Lo que una persona prende es de su instalación: el board, de la cuenta de la instalación, y cada
 * repo, uno que la instalación le deja ver. Sin esto, un admin de una cuenta declararía un repo de
 * otra, y ese repo tomaría la instalación de su ámbito (`ProjectRegistry.installationOf`): las
 * credenciales de su dueño dejarían de servirle (T225). El operador del runner no pasa por acá.
 */
async function assertOwned(
  access: AppAccess,
  actor: AppActor,
  body: Extract<AppFlowRequest, { enabled: true }>,
): Promise<void> {
  if (actor.kind === 'operator') return
  const account = actor.installation.account.login.toLowerCase()
  const { board } = body
  if (board.owner.toLowerCase() !== account) {
    throw new HttpError(422, `el board es de ${board.owner}, no de la cuenta de la instalación`)
  }
  const repos = 'number' in board ? (body.repos ?? []) : [`${board.owner}/${board.repo}`]
  const visible = (await access.visibleRepos(actor)) ?? new Set<string>()
  const foreign = repos.filter((repo) => !visible.has(repo.toLowerCase()))
  if (foreign.length > 0) {
    throw new HttpError(422, `repos que no son de la instalación: ${foreign.join(', ')}`)
  }
}

/** Prende el flujo de un ámbito: lo siembra, o lo separa si es un repo de un Project con flujo. */
function enableFlow(
  scopes: AppScopesApi,
  key: ScopeKey,
  body: Extract<AppFlowRequest, { enabled: true }>,
): AppFlowResult {
  const template = body.template ?? scopes.templateNames()[0]
  if (!template) throw new HttpError(422, 'este runner no tiene plantillas (`app.templates`)')
  try {
    const scope = scopes.enable({
      ...key,
      template,
      board: boardIn(body.board),
      ...(body.repos ? { repos: body.repos } : {}),
      ...(body.vars ? { vars: body.vars } : {}),
    })
    const view = summary(scopes, scope)
    return { enabled: true, action: view.separated_from ? 'separated' : 'enabled', scope: view }
  } catch (error) {
    throw unprocessable(error)
  }
}

export function appApi(router: ApiRouter, app: AppApi | undefined): void {
  const appOf = (): AppApi => {
    if (!app) throw new HttpError(404, 'este runner no tiene la App (`app:` en runner.yaml)')
    return app
  }
  appAccessApi(router, appOf, installationOf)
  ownRunnerApi(router, {
    access: () => appOf().access,
    runners: () => {
      const { runners } = appOf()
      if (!runners) throw new HttpError(404, 'este runner no registra runners propios')
      return runners
    },
    installationOf,
  })
  const scope = async (req: ApiRequest, need: AccessNeed) => {
    const installationId = installationOf(req)
    await appOf().access.authorize(req, installationId, need)
    return scopeKeyOf(req, installationId)
  }
  const reader = async (req: ApiRequest) => {
    const installationId = installationOf(req)
    const { access } = appOf()
    const actor = await access.authorize(req, installationId, 'read')
    return { key: scopeKeyOf(req, installationId), repos: () => access.visibleRepos(actor) }
  }
  // Antes que `blocksApi`: `…/events/types` también calza con `…/:blockKind/:blockId`.
  catalogApi(router, {
    catalog: () => {
      const { catalog } = appOf()
      if (!catalog) throw new HttpError(404, 'este runner no prueba flujos en seco')
      return catalog
    },
    scope,
    reader,
  })
  blocksApi(router, {
    blocks: () => {
      const { blocks } = appOf()
      if (!blocks) throw new HttpError(404, 'este runner no edita bloques')
      return blocks
    },
    scope,
  })

  // Sólo los ámbitos con flujo: los repos de la instalación, con y sin flujo, están en `…/repos`.
  router.get(
    `${BASE}/scopes`,
    async (req): Promise<AppScopeList> => {
      const { scopes, access } = appOf()
      const installationId = installationOf(req)
      await access.authorize(req, installationId, 'read')
      return {
        installation_id: installationId,
        paused: scopes.isPaused(installationId),
        scopes: scopes.list(installationId).map((scope) => summary(scopes, scope)),
      }
    },
    PUBLIC,
  )

  router.post(
    `${BASE}/scopes/:kind/:id/flow`,
    async (req): Promise<AppFlowResult> => {
      const { scopes, access } = appOf()
      const installationId = installationOf(req)
      const actor = await access.authorize(req, installationId, 'admin')
      const key = scopeKeyOf(req, installationId)
      const body = parseBody(AppFlowRequestSchema, await req.json())

      if (!body.enabled) return disableFlow(scopes, key)
      await assertOwned(access, actor, body)
      return enableFlow(scopes, key, body)
    },
    PUBLIC,
  )

  router.post(
    `${BASE}/pause`,
    async (req): Promise<AppPauseResult> => {
      const { scopes, access } = appOf()
      const installationId = installationOf(req)
      await access.authorize(req, installationId, 'admin')
      const { paused } = parseBody(AppPauseRequestSchema, await req.json())
      scopes.pause(installationId, paused)
      return { installation_id: installationId, paused }
    },
    PUBLIC,
  )
}
