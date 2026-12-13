/**
 * El flujo de desarrollo por repo (T69): refine → build → tests sobre los issues de los repos que
 * el admin de la instalación prende desde la web (`/api/app/installations/:installation/dev-flow`).
 * El interruptor se lee en cada despacho: prender o apagar un repo no reinicia el runner.
 */
import { z } from 'zod'

/** `owner/repo`, como lo devuelve GitHub. */
export const DEV_FLOW_REPO = /^[\w.-]+\/[\w.-]+$/

export const DevFlowRepoSchema = z.object({
  repo: z.string().regex(DEV_FLOW_REPO),
  enabled: z.boolean(),
  /** Cómo se trabaja en ese repo (cómo se valida, qué leer primero); vacío = las genéricas. */
  notes: z.string(),
  updated_at: z.string().optional(),
})
export type DevFlowRepo = z.infer<typeof DevFlowRepoSchema>

export const DevFlowResponseSchema = z.object({
  /** «Pausar todo»: ninguna card nueva corre, aunque su repo esté prendido. */
  paused: z.boolean(),
  /** Los repos que la instalación ve, prendidos o no. */
  repos: z.array(DevFlowRepoSchema),
})
export type DevFlowResponse = z.infer<typeof DevFlowResponseSchema>

export const DevFlowRepoInputSchema = z.object({
  enabled: z.boolean(),
  notes: z.string().max(4000).optional(),
})
export type DevFlowRepoInput = z.infer<typeof DevFlowRepoInputSchema>

export const DevFlowPauseInputSchema = z.object({ paused: z.boolean() })
export type DevFlowPauseInput = z.infer<typeof DevFlowPauseInputSchema>
