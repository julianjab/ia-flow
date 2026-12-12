import {
  type Flow,
  type FlowExport,
  FlowExportSchema,
  type FlowInput,
  type FlowPublishPreview,
  FlowPublishPreviewSchema,
  type FlowPublishResult,
  FlowPublishResultSchema,
  type FlowPublishTarget,
  FlowSchema,
  type FlowsResponse,
  FlowsResponseSchema,
} from '@ia-flow/shared'
import axios from 'axios'

/** Dónde viven los flujos: los del runner (`/api/flows`) o los de una instalación de la GitHub App
 *  (`/api/app/installations/:id/flows`, desde la página de config). */
let base = '/api/flows'

export function setFlowsBase(path: string): void {
  base = path
}

export function flowsBase(): string {
  return base
}

/** Los flujos y el catálogo con que se arman. */
export async function getFlows(): Promise<FlowsResponse> {
  const { data } = await axios.get<unknown>(base)
  return FlowsResponseSchema.parse(data)
}

/** Crea un flujo (sin `id`) o guarda uno entero. Un 422 trae qué falla, listo para mostrar. */
export async function saveFlow(id: string | null, input: FlowInput): Promise<Flow> {
  const { data } = await axios.post<unknown>(id ? `${base}/${id}` : base, input)
  return FlowSchema.parse(data)
}

export async function deleteFlow(id: string): Promise<void> {
  await axios.delete(`${base}/${id}`)
}

/** Un proyecto de la config del runner, leído como flujo nuevo. Un 422 dice qué no se lee. */
export async function importFlow(project: string): Promise<Flow> {
  const { data } = await axios.post<unknown>(`${base}/import`, { project })
  return FlowSchema.parse(data)
}

/** Los archivos de la config que escribe el flujo guardado: sólo cambian los que se editaron. */
export async function exportFlow(id: string): Promise<FlowExport> {
  const { data } = await axios.get<unknown>(`${base}/${id}/export`)
  return FlowExportSchema.parse(data)
}

/** Qué cambiaría el flujo guardado en la rama base del repo de config. */
export async function previewPublish(
  id: string,
  target: FlowPublishTarget,
): Promise<FlowPublishPreview> {
  const { data } = await axios.post<unknown>(`${base}/${id}/publish/preview`, { target })
  return FlowPublishPreviewSchema.parse(data)
}

/** Abre la PR con lo que se vio en el preview. Un 409: la base se movió, hay que volver a mirar. */
export async function publishFlow(
  id: string,
  target: FlowPublishTarget,
  baseSha: string,
): Promise<FlowPublishResult> {
  const { data } = await axios.post<unknown>(`${base}/${id}/publish`, { target, base_sha: baseSha })
  return FlowPublishResultSchema.parse(data)
}
