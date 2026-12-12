/**
 * Las fuentes de webhook genérico (`POST /hooks/:installation/:fuente`): un sistema cualquiera
 * («acme») le manda eventos firmados al runner. La web las crea, ve y regenera
 * (`/api/app/installations/:installation/hooks`); el secreto sólo viaja al crear o regenerar.
 */
import { z } from 'zod'

/** El nombre de una fuente: es el prefijo de sus tipos (`acme` → `acme.lead_created`) y va en la
 *  URL, así que sólo minúsculas, dígitos y guiones sueltos (ni al final ni dobles). */
export const HOOK_SOURCE_NAME = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/

/** Una ruta del payload (`lead.id`, `event`). */
const PayloadPath = z
  .string()
  .trim()
  .regex(/^[\w-]+(\.[\w-]+)*$/, 'una ruta del payload, ej. lead.id')

export const HookSourceInputSchema = z.object({
  name: z
    .string()
    .min(2)
    .max(40)
    .regex(HOOK_SOURCE_NAME, 'minúsculas, dígitos y guiones sueltos; empieza con una letra'),
  /** De dónde sale el nombre del evento si no viene en `X-Ia-Flow-Event` (default `event`). */
  event_field: PayloadPath.optional(),
  /** Quién lo causó (`actor` del evento, lo lee «No es eco»). */
  actor_field: PayloadPath.optional(),
  /** El id del evento si no viene en `X-Ia-Flow-Delivery`: un reintento con el mismo id es
   *  «duplicado». */
  id_field: PayloadPath.optional(),
})
export type HookSourceInput = z.input<typeof HookSourceInputSchema>

export const HookSourceSchema = HookSourceInputSchema.extend({
  created_at: z.string(),
  /** La última vez que se regeneró el secreto (al crearla, igual a `created_at`). */
  rotated_at: z.string(),
  /** La ruta a la que se le manda (`/hooks/191370210/acme`), relativa al runner. */
  path: z.string(),
})
export type HookSource = z.infer<typeof HookSourceSchema>

export const HookSourcesResponseSchema = z.object({ sources: z.array(HookSourceSchema) })
export type HookSourcesResponse = z.infer<typeof HookSourcesResponseSchema>

/** Al crear o regenerar: el secreto, que no se vuelve a mostrar. */
export const HookSecretResponseSchema = z.object({
  source: HookSourceSchema,
  secret: z.string(),
})
export type HookSecretResponse = z.infer<typeof HookSecretResponseSchema>
