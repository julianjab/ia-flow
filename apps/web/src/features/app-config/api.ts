import {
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
