import {
  type AppInstallationsResponse,
  AppInstallationsResponseSchema,
  type AppToken,
  AppTokenSchema,
} from '@ia-flow/shared'
import axios from 'axios'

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
