import {
  type Flow,
  type FlowInput,
  FlowSchema,
  type FlowsResponse,
  FlowsResponseSchema,
} from '@ia-flow/shared'
import axios from 'axios'

/** Los flujos del runner y el catálogo con que se arman (`GET /api/flows`). */
export async function getFlows(): Promise<FlowsResponse> {
  const { data } = await axios.get<unknown>('/api/flows')
  return FlowsResponseSchema.parse(data)
}

/** Crea un flujo (sin `id`) o guarda uno entero. Un 422 trae qué falla, listo para mostrar. */
export async function saveFlow(id: string | null, input: FlowInput): Promise<Flow> {
  const { data } = await axios.post<unknown>(id ? `/api/flows/${id}` : '/api/flows', input)
  return FlowSchema.parse(data)
}

export async function deleteFlow(id: string): Promise<void> {
  await axios.delete(`/api/flows/${id}`)
}
