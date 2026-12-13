import {
  type DevFlowRepo,
  type DevFlowRepoInput,
  DevFlowRepoSchema,
  type DevFlowResponse,
  DevFlowResponseSchema,
} from '@ia-flow/shared'
import axios from 'axios'

/**
 * El flujo de desarrollo por repo de una instalación de la App: qué repos corren refine → build →
 * tests y sus notas. Prender un repo sin CI da 409, con el mensaje para mostrar tal cual.
 */
const base = (installation: string) =>
  `/api/app/installations/${encodeURIComponent(installation)}/dev-flow`

export async function getDevFlow(installation: string): Promise<DevFlowResponse> {
  const { data } = await axios.get<unknown>(base(installation))
  return DevFlowResponseSchema.parse(data)
}

export async function saveDevFlowRepo(
  installation: string,
  repo: string,
  input: DevFlowRepoInput,
): Promise<DevFlowRepo> {
  const [owner, name] = repo.split('/')
  const { data } = await axios.post<unknown>(
    `${base(installation)}/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`,
    input,
  )
  return DevFlowRepoSchema.parse(data)
}

export async function setDevFlowPaused(
  installation: string,
  paused: boolean,
): Promise<DevFlowResponse> {
  const { data } = await axios.post<unknown>(`${base(installation)}/pause`, { paused })
  return DevFlowResponseSchema.parse(data)
}
