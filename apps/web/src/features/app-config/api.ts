import {
  type ActionCatalog,
  ActionCatalogSchema,
  type AppFlowRequest,
  type AppFlowResult,
  AppFlowResultSchema,
  type AppInfo,
  AppInfoSchema,
  type AppInstallations,
  AppInstallationsSchema,
  type AppRepos,
  AppReposSchema,
  type AppScopeKind,
  type AppScopeList,
  AppScopeListSchema,
  type AppToken,
  AppTokenSchema,
  type BlockChange,
  type BlockKind,
  type BlockRead,
  BlockReadSchema,
  type BlockSummary,
  BlockSummarySchema,
  type DryRunRequest,
  type DryRunResult,
  DryRunResultSchema,
  type EventSampleList,
  EventSampleListSchema,
  type EventTypeList,
  EventTypeListSchema,
  type SaveBlockResult,
  SaveBlockResultSchema,
  type ValidateResult,
  ValidateResultSchema,
} from '@ia-flow/shared'
import axios from 'axios'

// La App de configuración habla con `/api/app` del runner elegido. Lo que es de una persona va con
// SU token de la App (`x-github-token`, el del OAuth de `session.ts`), nunca con el de la bandeja:
// el runner decide con él qué instalaciones ve y cuáles administra.

const person = (token: string) => ({ headers: { 'x-github-token': token } })
const installation = (id: number) => `/api/app/installations/${id}`

/** La App de este runner: su client id, su slug y si hay login (`GET /api/app/info`, sin auth). */
export async function getAppInfo(): Promise<AppInfo> {
  const { data } = await axios.get<unknown>('/api/app/info')
  return AppInfoSchema.parse(data)
}

/** El `code` que GitHub devolvió al callback, canjeado por el token de la persona. */
export async function exchangeCode(code: string): Promise<AppToken> {
  const { data } = await axios.post<unknown>('/api/app/auth/token', { code })
  return AppTokenSchema.parse(data)
}

/** Las instalaciones de la App que ve la persona, con `can_admin` y su runner. */
export async function getInstallations(token: string): Promise<AppInstallations> {
  const { data } = await axios.get<unknown>('/api/app/installations', person(token))
  return AppInstallationsSchema.parse(data)
}

/** Los repos de una instalación que ve la persona, con `flow`. */
export async function getRepos(token: string, installationId: number): Promise<AppRepos> {
  const { data } = await axios.get<unknown>(`${installation(installationId)}/repos`, person(token))
  return AppReposSchema.parse(data)
}

/** Los ámbitos con el flujo prendido de una instalación. */
export async function getScopes(token: string, installationId: number): Promise<AppScopeList> {
  const { data } = await axios.get<unknown>(`${installation(installationId)}/scopes`, person(token))
  return AppScopeListSchema.parse(data)
}

/** Prende o apaga el flujo de un ámbito: en un repo de un proyecto, lo separa o lo vuelve. */
export async function setFlow(
  token: string,
  installationId: number,
  scope: { kind: AppScopeKind; id: string },
  body: AppFlowRequest,
): Promise<AppFlowResult> {
  const path = `${installation(installationId)}/scopes/${scope.kind}/${encodeURIComponent(scope.id)}/flow`
  const { data } = await axios.post<unknown>(path, body, person(token))
  return AppFlowResultSchema.parse(data)
}

/** Un ámbito de una instalación: la base de sus bloques y su catálogo. */
export interface ScopeRef {
  installationId: number
  kind: AppScopeKind
  id: string
}

const scopePath = (s: ScopeRef) =>
  `${installation(s.installationId)}/scopes/${s.kind}/${encodeURIComponent(s.id)}`

/** El índice de la fuente del ámbito: sus bloques, su `rev` y sus problemas. */
export async function getBlocks(token: string, scope: ScopeRef): Promise<BlockSummary> {
  const { data } = await axios.get<unknown>(`${scopePath(scope)}/blocks`, person(token))
  return BlockSummarySchema.parse(data)
}

/** Un bloque, con el `rev` de la fuente al leerlo. */
export async function getBlock(
  token: string,
  scope: ScopeRef,
  kind: BlockKind,
  id: string,
): Promise<BlockRead> {
  const path = `${scopePath(scope)}/${kind}/${encodeURIComponent(id)}`
  const { data } = await axios.get<unknown>(path, person(token))
  return BlockReadSchema.parse(data)
}

/** Guarda un bloque entero sobre el `rev` que se leyó: 409 si otro guardó antes, 422 si no pasa. */
export async function putBlock(
  token: string,
  scope: ScopeRef,
  kind: BlockKind,
  id: string,
  body: { doc: Record<string, unknown>; if_rev: number },
): Promise<SaveBlockResult> {
  const path = `${scopePath(scope)}/${kind}/${encodeURIComponent(id)}`
  const { data } = await axios.put<unknown>(path, body, person(token))
  return SaveBlockResultSchema.parse(data)
}

/** Los avisos que la fuente conoce, con sus datos. */
export async function getEventTypes(token: string, scope: ScopeRef): Promise<EventTypeList> {
  const { data } = await axios.get<unknown>(`${scopePath(scope)}/events/types`, person(token))
  return EventTypeListSchema.parse(data)
}

/** Las últimas muestras reales de un aviso, de la más nueva a la más vieja. */
export async function getSamples(
  token: string,
  scope: ScopeRef,
  type: string,
): Promise<EventSampleList> {
  const path = `${scopePath(scope)}/events/types/${encodeURIComponent(type)}/samples`
  const { data } = await axios.get<unknown>(path, person(token))
  return EventSampleListSchema.parse(data)
}

/** Las acciones que la fuente puede usar en un paso. */
export async function getActions(token: string, scope: ScopeRef): Promise<ActionCatalog> {
  const { data } = await axios.get<unknown>(`${scopePath(scope)}/catalog/actions`, person(token))
  return ActionCatalogSchema.parse(data)
}

/** Valida un borrador (uno o varios bloques) contra la fuente guardada, sin guardar nada. */
export async function validate(
  token: string,
  scope: ScopeRef,
  changes: BlockChange[],
): Promise<ValidateResult> {
  const { data } = await axios.post<unknown>(
    `${scopePath(scope)}/validate`,
    { changes },
    person(token),
  )
  return ValidateResultSchema.parse(data)
}

/** Qué pasaría con un aviso (una muestra guardada), con el borrador aplicado. Nada corre. */
export async function dryRun(
  token: string,
  scope: ScopeRef,
  request: DryRunRequest,
): Promise<DryRunResult> {
  const { data } = await axios.post<unknown>(`${scopePath(scope)}/dry-run`, request, person(token))
  return DryRunResultSchema.parse(data)
}

/** Borra un bloque sobre el `rev` que se leyó: 409 si otro guardó antes. */
export async function deleteBlock(
  token: string,
  scope: ScopeRef,
  kind: BlockKind,
  id: string,
  ifRev: number,
): Promise<SaveBlockResult> {
  const path = `${scopePath(scope)}/${kind}/${encodeURIComponent(id)}`
  const { data } = await axios.delete<unknown>(path, {
    ...person(token),
    params: { if_rev: ifRev },
  })
  return SaveBlockResultSchema.parse(data)
}
