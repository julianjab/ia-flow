/**
 * Los ámbitos de una instalación de la GitHub App (la App de configuración, T180 B2): un repo o un
 * GitHub Project v2 con el flujo prendido, prender o apagar el flujo de uno y «pausar todo».
 * `GET|POST /api/app/installations/:i/…` del runner.
 */
import { z } from 'zod'

export const AppScopeKindSchema = z.enum(['repo', 'project'])

/** El board de un ámbito: un repo usa sus issues; un Project, el Project v2 de su org o usuario. */
export const AppScopeBoardSchema = z.union([
  z.object({ owner: z.string().min(1), repo: z.string().min(1) }).strict(),
  z
    .object({
      owner_kind: z.enum(['orgs', 'users']),
      owner: z.string().min(1),
      number: z.number().int().positive(),
    })
    .strict(),
])

/** Un ámbito con el flujo prendido. `separated_from`: el Project con flujo del que se separó un
 *  repo (corre su flujo propio en vez del de ese Project). */
export const AppScopeSummarySchema = z.object({
  kind: AppScopeKindSchema,
  id: z.string(),
  template: z.string(),
  source_id: z.string(),
  board: AppScopeBoardSchema,
  repos: z.array(z.string()),
  separated_from: z.object({ kind: z.literal('project'), id: z.string() }).optional(),
  paused: z.boolean(),
})

/** `GET …/installations/:i/scopes`. */
export const AppScopeListSchema = z.object({
  installation_id: z.number().int(),
  paused: z.boolean(),
  scopes: z.array(AppScopeSummarySchema),
})

/**
 * `POST …/installations/:i/scopes/:kind/:id/flow`. Prender un repo que está en un Project con
 * flujo lo **separa** (arranca con una copia del flujo del Project); apagar un repo separado lo
 * **vuelve al proyecto**. `template`: sin él, la primera plantilla del runner.
 */
export const AppFlowRequestSchema = z.discriminatedUnion('enabled', [
  z
    .object({
      enabled: z.literal(true),
      template: z.string().min(1).optional(),
      board: AppScopeBoardSchema,
      repos: z.array(z.string().regex(/^[^/\s]+\/[^/\s]+$/)).optional(),
      vars: z.record(z.string(), z.unknown()).optional(),
    })
    .strict(),
  z.object({ enabled: z.literal(false) }).strict(),
])

/** Qué hizo el `POST …/flow`: `separated` y `returned` sólo en un repo dentro de un Project. */
export const AppFlowResultSchema = z.object({
  enabled: z.boolean(),
  action: z.enum(['enabled', 'separated', 'disabled', 'returned']),
  scope: AppScopeSummarySchema.optional(),
})

/** `POST …/installations/:i/pause`. */
export const AppPauseRequestSchema = z.object({ paused: z.boolean() }).strict()

export const AppPauseResultSchema = z.object({
  installation_id: z.number().int(),
  paused: z.boolean(),
})

export type AppScopeKind = z.infer<typeof AppScopeKindSchema>
export type AppScopeBoard = z.infer<typeof AppScopeBoardSchema>
export type AppScopeSummary = z.infer<typeof AppScopeSummarySchema>
export type AppScopeList = z.infer<typeof AppScopeListSchema>
export type AppFlowRequest = z.infer<typeof AppFlowRequestSchema>
export type AppFlowResult = z.infer<typeof AppFlowResultSchema>
export type AppPauseRequest = z.infer<typeof AppPauseRequestSchema>
export type AppPauseResult = z.infer<typeof AppPauseResultSchema>
