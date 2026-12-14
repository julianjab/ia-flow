/**
 * El acceso de personas a la App de configuración (T180 B3): los datos de la App, el canje del
 * `code` de OAuth por un token, las instalaciones de quien entró (con `can_admin` y el runner que
 * las atiende) y los repos de una instalación. `GET|POST /api/app/…` del runner.
 */
import { z } from 'zod'

/** `GET /api/app/info`. Sin `client_id`/`client_secret` en el runner: `login_available: false` y
 *  `client_id: null`. `slug`: el de la GitHub App, para armar el link de instalarla. */
export const AppInfoSchema = z.object({
  client_id: z.string().nullable(),
  slug: z.string().optional(),
  login_available: z.boolean(),
  /** Un runner propio (B7): la instalación que atiende (`app.ownInstallation` de su runner.yaml).
   *  El compartido lo pide antes de registrarlo para esa instalación. */
  serves_installation: z.number().int().positive().optional(),
})

/** `POST /api/app/auth/token`: el `code` que GitHub devolvió al callback del OAuth. */
export const AppTokenRequestSchema = z.object({ code: z.string().min(1) }).strict()

/** El token de la persona. El `refresh_token` nunca sale del runner. */
export const AppTokenSchema = z.object({
  access_token: z.string(),
  token_type: z.string(),
  scope: z.string().optional(),
})

export const AppInstallationSchema = z.object({
  id: z.number().int(),
  account: z.object({ login: z.string(), type: z.enum(['User', 'Organization']) }),
  /** Puede escribir: la cuenta es la persona, o es admin de la organización. */
  can_admin: z.boolean(),
  /** A qué runner le habla la web para esta instalación. `own`: un runner propio (B7). */
  runner: z.object({ url: z.string().nullable(), own: z.boolean() }),
})

/** `GET /api/app/installations` (con `x-github-token`). */
export const AppInstallationsSchema = z.object({
  installations: z.array(AppInstallationSchema),
})

/** Un repo de la instalación. `flow`: corre un flujo (su ámbito propio o el de su Project). */
export const AppRepoSchema = z.object({
  id: z.number().int(),
  full_name: z.string(),
  flow: z.boolean(),
})

/** `GET /api/app/installations/:i/repos` (con `x-github-token`). */
export const AppReposSchema = z.object({ repos: z.array(AppRepoSchema) })

/** `PUT /api/app/installations/:i/runner`: la URL base del runner propio (la que responde
 *  `GET <url>/api/app/info`). */
export const AppRunnerRegistrationRequestSchema = z.object({ url: z.string().url() }).strict()

/** La respuesta del registro. `secret` (el secreto de registro) sale UNA sola vez: el runner propio
 *  lo configura en `IA_FLOW_APP_FORWARD_SECRET` y con él verifica cada webhook reenviado. Un PUT
 *  nuevo lo rota (`rotated: true`): el anterior deja de valer. */
export const AppRunnerRegistrationSchema = z.object({
  installation_id: z.number().int(),
  url: z.string(),
  secret: z.string(),
  rotated: z.boolean(),
})

/** `DELETE /api/app/installations/:i/runner`: la instalación vuelve al runner compartido. */
export const AppRunnerRemovalSchema = z.object({
  installation_id: z.number().int(),
  removed: z.literal(true),
})

/** `POST /api/app/installations/:i/runner/token` (B7b): el token de GitHub de ESA instalación que
 *  el runner compartido (el que tiene la clave de la App) le emite a su runner propio. Lo pide el
 *  propio firmando con su secreto de registro; `expires_at` es el de GitHub (ISO 8601, ~1 h). */
export const AppRunnerTokenSchema = z.object({
  token: z.string().min(1),
  expires_at: z.string().min(1),
})

export type AppInfo = z.infer<typeof AppInfoSchema>
export type AppTokenRequest = z.infer<typeof AppTokenRequestSchema>
export type AppToken = z.infer<typeof AppTokenSchema>
export type AppInstallation = z.infer<typeof AppInstallationSchema>
export type AppInstallations = z.infer<typeof AppInstallationsSchema>
export type AppRepo = z.infer<typeof AppRepoSchema>
export type AppRepos = z.infer<typeof AppReposSchema>
export type AppRunnerRegistrationRequest = z.infer<typeof AppRunnerRegistrationRequestSchema>
export type AppRunnerRegistration = z.infer<typeof AppRunnerRegistrationSchema>
export type AppRunnerRemoval = z.infer<typeof AppRunnerRemovalSchema>
export type AppRunnerToken = z.infer<typeof AppRunnerTokenSchema>
