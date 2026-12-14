/**
 * La API de los ámbitos de la App (`packages/shared/src/appScopes.ts` es su contrato), bajo
 * `/api/app/installations/:installation/…`:
 *
 *   GET  …/scopes                    los ámbitos con el flujo prendido
 *   POST …/scopes/:kind/:id/flow     prender o apagar el flujo (separar un repo / volver al proyecto)
 *   POST …/pause                     «pausar todo» la instalación
 *
 * Sin la App en este runner (`app:` en runner.yaml), 404. El acceso pasa por `authorize`.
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
import { type AppScope, type ScopeBoard, type ScopeKey, sourceIdOf } from './AppScope.js'
import type { AppScopes } from './AppScopes.js'

/** Lo que la API usa de `AppScopes`. */
export type AppScopesApi = Pick<
  AppScopes,
  'list' | 'enable' | 'disable' | 'projectOf' | 'pause' | 'isPaused' | 'templateNames'
>

const BASE = '/api/app/installations/:installation'

/**
 * El único punto de acceso a una instalación. Hoy alcanza con el token del runner
 * (`x-ia-flow-token`), que ya verificó `ApiRouter` porque estas rutas no son públicas.
 *
 * B3: el login de personas. Las rutas pasan a públicas en el router y esto exige el
 * `x-github-token` de quien pide, con `can_admin` en `installationId` (`/user/installations`):
 * sin acceso, 404 (no revelar que la instalación existe); sin admin al escribir, 403.
 */
async function authorize(_req: ApiRequest, _installationId: number): Promise<void> {}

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

export function appApi(router: ApiRouter, app: AppScopesApi | undefined): void {
  const appOf = (): AppScopesApi => {
    if (!app) throw new HttpError(404, 'este runner no tiene la App (`app:` en runner.yaml)')
    return app
  }

  // Sólo los ámbitos con flujo: listar los repos y los Projects de la instalación que todavía no
  // lo tienen pide el token de la instalación en GitHub, y eso entra con el login (B3).
  router.get(`${BASE}/scopes`, async (req): Promise<AppScopeList> => {
    const scopes = appOf()
    const installationId = installationOf(req)
    await authorize(req, installationId)
    return {
      installation_id: installationId,
      paused: scopes.isPaused(installationId),
      scopes: scopes.list(installationId).map((scope) => summary(scopes, scope)),
    }
  })

  router.post(`${BASE}/scopes/:kind/:id/flow`, async (req): Promise<AppFlowResult> => {
    const scopes = appOf()
    const installationId = installationOf(req)
    await authorize(req, installationId)
    const key = scopeKeyOf(req, installationId)
    const body = parseBody(AppFlowRequestSchema, await req.json())

    return body.enabled ? enableFlow(scopes, key, body) : disableFlow(scopes, key)
  })

  router.post(`${BASE}/pause`, async (req): Promise<AppPauseResult> => {
    const scopes = appOf()
    const installationId = installationOf(req)
    await authorize(req, installationId)
    const { paused } = parseBody(AppPauseRequestSchema, await req.json())
    scopes.pause(installationId, paused)
    return { installation_id: installationId, paused }
  })
}
