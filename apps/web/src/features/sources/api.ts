import {
  type HookSecretResponse,
  HookSecretResponseSchema,
  type HookSource,
  type HookSourceInput,
  HookSourcesResponseSchema,
} from '@ia-flow/shared'
import axios from 'axios'

/**
 * Las fuentes de webhook genérico de una instalación de la App (`/hooks/:installation/:fuente`).
 * El secreto sólo viene al crear o regenerar; el login viaja en `x-github-token`, como el lienzo.
 */
const base = (installation: string) =>
  `/api/app/installations/${encodeURIComponent(installation)}/hooks`

export async function getSources(installation: string): Promise<HookSource[]> {
  const { data } = await axios.get<unknown>(base(installation))
  return HookSourcesResponseSchema.parse(data).sources
}

export async function createSource(
  installation: string,
  input: HookSourceInput,
): Promise<HookSecretResponse> {
  const { data } = await axios.post<unknown>(base(installation), input)
  return HookSecretResponseSchema.parse(data)
}

export async function rotateSecret(
  installation: string,
  name: string,
): Promise<HookSecretResponse> {
  const { data } = await axios.post<unknown>(
    `${base(installation)}/${encodeURIComponent(name)}/secret`,
  )
  return HookSecretResponseSchema.parse(data)
}

export async function deleteSource(installation: string, name: string): Promise<void> {
  await axios.delete(`${base(installation)}/${encodeURIComponent(name)}`)
}

/** A dónde se mandan los eventos: el runner de la App (`VITE_APP_API`), o esta misma página. */
export function runnerOrigin(): string {
  return (axios.defaults.baseURL ?? window.location.origin).replace(/\/$/, '')
}
