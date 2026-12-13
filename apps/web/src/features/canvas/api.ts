import {
  type CanvasChain,
  CanvasChainSchema,
  type CanvasEvent,
  CanvasEventsResponseSchema,
  type CanvasPipeline,
  type CanvasPipelineInput,
  CanvasPipelineSchema,
  CanvasPipelinesResponseSchema,
  type CanvasSettings,
  CanvasSettingsSchema,
  type CatalogAction,
  CatalogActionsResponseSchema,
  type CompositeActionInput,
  CompositeActionInputSchema,
  CompositeActionsResponseSchema,
  type CompositeActionUsage,
  CompositeActionUsageSchema,
  type EventSampleInfo,
  EventSamplesResponseSchema,
  type EventSchema,
  EventSchemaSchema,
  type EventTypeInfo,
  EventTypesResponseSchema,
  HookSourcesResponseSchema,
  type SavedCondition,
  type SavedConditionInput,
  SavedConditionInputSchema,
  SavedConditionSchema,
  SavedConditionsResponseSchema,
  type SavedConditionUsage,
} from '@ia-flow/shared'
import axios from 'axios'

/**
 * El lienzo de eventos de una instalación de la GitHub App. Todo cuelga de
 * `/api/app/installations/:installation/`; el login de GitHub viaja en `x-github-token`, que le
 * pone el interceptor de la página de config (`features/app-session/session.ts`).
 */
const base = (installation: string) => `/api/app/installations/${encodeURIComponent(installation)}`

const typePath = (installation: string, type: string) =>
  `${base(installation)}/events/types/${encodeURIComponent(type)}`

/** Los tipos de evento que conoce el runner, con su origen y cuántas muestras tiene. */
export async function getEventTypes(installation: string): Promise<EventTypeInfo[]> {
  const { data } = await axios.get<unknown>(`${base(installation)}/events/types`)
  return EventTypesResponseSchema.parse(data).types
}

/** Los campos de un tipo: declarados o inferidos de sus muestras. */
export async function getEventSchema(installation: string, type: string): Promise<EventSchema> {
  const { data } = await axios.get<unknown>(`${typePath(installation, type)}/schema`)
  return EventSchemaSchema.parse(data)
}

/** Las últimas muestras de un tipo, para la prueba en seco. */
export async function getEventSamples(
  installation: string,
  type: string,
): Promise<EventSampleInfo[]> {
  const { data } = await axios.get<unknown>(`${typePath(installation, type)}/samples`)
  return EventSamplesResponseSchema.parse(data).samples
}

/** Las acciones que un paso puede correr (con su input como JSON Schema) y los providers con que
 *  puede correr un agente (el primero es el default del runner). */
export async function getCatalogActions(
  installation: string,
): Promise<{ actions: CatalogAction[]; providers: string[]; repos: string[] }> {
  const { data } = await axios.get<unknown>(`${base(installation)}/catalog/actions`)
  const { actions, providers, repos } = CatalogActionsResponseSchema.parse(data)
  return { actions, providers, repos }
}

/** Los nombres de las fuentes de webhook de la instalación: con cuál firmar un paso `http`. El
 *  secreto no viaja; el runner lo pone al mandar el request. Es el mismo GET que
 *  `features/sources/api.ts`: no se importa de ahí porque una feature no importa otra. */
export async function getHookSourceNames(installation: string): Promise<string[]> {
  const { data } = await axios.get<unknown>(`${base(installation)}/hooks`)
  return HookSourcesResponseSchema.parse(data).sources.map((source) => source.name)
}

/** Las condiciones guardadas que una pipeline puede usar por id («No es eco»), y el login del
 *  runner (`{{runner.bot}}`) con que se expanden, si el runner lo sabe. */
export async function getSavedConditions(
  installation: string,
): Promise<{ conditions: SavedConditionUsage[]; bot?: string }> {
  const { data } = await axios.get<unknown>(`${base(installation)}/canvas/conditions`)
  return SavedConditionsResponseSchema.parse(data)
}

/** Crea (`existing` false) o edita una condición guardada. Un 409 (el id existe) o un 422 (rompe
 *  una pipeline que la usa) traen en `error` el motivo. */
export async function saveCondition(
  installation: string,
  input: SavedConditionInput,
  existing: boolean,
): Promise<SavedCondition> {
  const body = SavedConditionInputSchema.parse(input)
  const url = existing
    ? `${base(installation)}/canvas/conditions/${encodeURIComponent(body.id)}`
    : `${base(installation)}/canvas/conditions`
  const { data } = await axios.post<unknown>(url, body)
  return SavedConditionSchema.parse(data)
}

/** Borra una condición no sembrada. Un 409 dice dónde se usa. */
export async function deleteCondition(installation: string, id: string): Promise<void> {
  await axios.delete(`${base(installation)}/canvas/conditions/${encodeURIComponent(id)}`)
}

/** Las acciones compuestas de la instalación («avisar y anotar»), con las pipelines que usan
 *  cada una. */
export async function getCompositeActions(installation: string): Promise<CompositeActionUsage[]> {
  const { data } = await axios.get<unknown>(`${base(installation)}/canvas/actions`)
  return CompositeActionsResponseSchema.parse(data).actions
}

/** Crea (`existing` false) o edita una acción compuesta. Un 409 (el id existe) o un 422 (usa un
 *  parámetro que no declara, o rompe una pipeline que la usa) traen en `error` el motivo. */
export async function saveCompositeAction(
  installation: string,
  input: CompositeActionInput,
  existing: boolean,
): Promise<CompositeActionUsage> {
  const body = CompositeActionInputSchema.parse(input)
  const url = existing
    ? `${base(installation)}/canvas/actions/${encodeURIComponent(body.id)}`
    : `${base(installation)}/canvas/actions`
  const { data } = await axios.post<unknown>(url, body)
  return CompositeActionUsageSchema.parse(data)
}

/** Borra una acción compuesta. Un 409 dice dónde se usa. */
export async function deleteCompositeAction(installation: string, id: string): Promise<void> {
  await axios.delete(`${base(installation)}/canvas/actions/${encodeURIComponent(id)}`)
}

/** Las pipelines del lienzo, y si el runner las guarda en memoria (se pierden al relanzarlo). */
export async function getPipelines(
  installation: string,
): Promise<{ pipelines: CanvasPipeline[]; inMemory: boolean }> {
  const { data } = await axios.get<unknown>(`${base(installation)}/canvas`)
  const parsed = CanvasPipelinesResponseSchema.parse(data)
  return { pipelines: parsed.pipelines, inMemory: parsed.in_memory }
}

/** Crea (sin `id`) o guarda una pipeline entera. Un 422 trae en `error` qué falla, en castellano. */
export async function savePipeline(
  installation: string,
  id: string | null,
  input: CanvasPipelineInput,
): Promise<CanvasPipeline> {
  const url = id
    ? `${base(installation)}/canvas/${encodeURIComponent(id)}`
    : `${base(installation)}/canvas`
  const { data } = await axios.post<unknown>(url, input)
  return CanvasPipelineSchema.parse(data)
}

export async function deletePipeline(installation: string, id: string): Promise<void> {
  await axios.delete(`${base(installation)}/canvas/${encodeURIComponent(id)}`)
}

/** Lo que llegó para una pipeline: los eventos de su tipo y si corrió o por qué no. */
export async function getPipelineEvents(installation: string, id: string): Promise<CanvasEvent[]> {
  const { data } = await axios.get<unknown>(
    `${base(installation)}/canvas/${encodeURIComponent(id)}/events`,
  )
  return CanvasEventsResponseSchema.parse(data).events
}

/** Los ajustes del lienzo de la org: sus topes (vacío = sin tope). */
export async function getSettings(installation: string): Promise<CanvasSettings> {
  const { data } = await axios.get<unknown>(`${base(installation)}/canvas/settings`)
  return CanvasSettingsSchema.parse(data)
}

export async function saveSettings(
  installation: string,
  settings: CanvasSettings,
): Promise<CanvasSettings> {
  const { data } = await axios.post<unknown>(`${base(installation)}/canvas/settings`, settings)
  return CanvasSettingsSchema.parse(data)
}

/** La cadena de un origin: el evento que llegó, lo que derivó de él y lo que lleva gastado. */
export async function getChain(installation: string, origin: string): Promise<CanvasChain> {
  const { data } = await axios.get<unknown>(
    `${base(installation)}/canvas/chains/${encodeURIComponent(origin)}`,
  )
  return CanvasChainSchema.parse(data)
}
