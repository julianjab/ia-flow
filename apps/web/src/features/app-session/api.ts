import {
  type AppInfo,
  AppInfoSchema,
  type AppInstallationsResponse,
  AppInstallationsResponseSchema,
  type AppToken,
  AppTokenSchema,
} from '@ia-flow/shared'
import axios from 'axios'

/** Las llamadas siguientes van a este runner (`''`: esta misma página). */
export function pointAt(base: string): void {
  axios.defaults.baseURL = base
}

/** Lo público de la App del runner elegido: su client id, para el login. */
export async function getAppInfo(): Promise<AppInfo> {
  const { data } = await axios.get<unknown>('/api/app/info')
  return AppInfoSchema.parse(data)
}

/** El `code` que GitHub dejó en el callback, cambiado por el backend (que tiene el secret). */
export async function exchangeCode(code: string, redirectUri: string): Promise<AppToken> {
  const { data } = await axios.post<unknown>('/api/app/auth/token', {
    code,
    redirect_uri: redirectUri,
  })
  return AppTokenSchema.parse(data)
}

/** Las instalaciones de la App en las que la persona puede entrar. */
export async function getInstallations(): Promise<AppInstallationsResponse> {
  const { data } = await axios.get<unknown>('/api/app/installations')
  return AppInstallationsResponseSchema.parse(data)
}
