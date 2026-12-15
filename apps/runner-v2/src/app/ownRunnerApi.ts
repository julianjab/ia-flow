/**
 * El registro del runner propio de una instalación (B7, `packages/shared/src/app.ts`):
 *
 *   PUT    /api/app/installations/:i/runner  { url }  registrar o rotar → la URL y el secreto (una vez)
 *   DELETE /api/app/installations/:i/runner           volver al compartido
 *   POST   /api/app/installations/:i/runner/token     el runner propio pide el token de SU
 *                                                     instalación (B7b) → `{ token, expires_at }`
 *
 * Registrar y quitar: sólo un admin de la instalación (o el operador). Quien no la ve: 404; sin
 * `can_admin`: 403; una URL que no se puede llamar, no responde o no declara la instalación: 422,
 * sin guardar nada.
 *
 * El token: la autenticación es la firma (`http/runnerSignature.ts`) con el secreto de registro de
 * esa instalación sobre `${ts}.${nonce}.POST /api/app/installations/<i>/runner/token.${cuerpo}`.
 * Firma mala, ausente, de otro secreto u otra ruta, sin nonce, timestamp fuera de ±5 min o
 * instalación sin runner propio: 401. El mismo nonce otra vez (un pedido capturado y repetido): 401. Si este runner no es una App: 503; si GitHub no canjea el token: 502.
 */
import {
  type AppRunnerRegistration,
  AppRunnerRegistrationRequestSchema,
  type AppRunnerRemoval,
  type AppRunnerToken,
} from '@ia-flow/shared'
import { type ApiRequest, type ApiRouter, HttpError } from '../http/ApiRouter.js'
import {
  RUNNER_TOKEN_NONCE_HEADER,
  RUNNER_TOKEN_SIGNATURE_HEADER,
  RUNNER_TOKEN_TIMESTAMP_HEADER,
} from '../http/runnerSignature.js'
import type { AppAccess } from './AppAccess.js'
import {
  type OwnRunners,
  RunnerRejectedError,
  SecretsUnavailableError,
  TokenNotIssuedError,
  TokenRateLimitedError,
  TokenRequestRefusedError,
  TokenUnavailableError,
} from './OwnRunners.js'

export type OwnRunnersApi = Pick<OwnRunners, 'of' | 'register' | 'unregister' | 'issueToken'>

export interface OwnRunnerApiDeps {
  access: () => AppAccess
  /** Sin runners propios en este runner: 404. */
  runners: () => OwnRunnersApi
  installationOf: (req: ApiRequest) => number
}

const PATH = '/api/app/installations/:installation/runner'

export function ownRunnerApi(router: ApiRouter, deps: OwnRunnerApiDeps): void {
  router.put(
    PATH,
    async (req): Promise<AppRunnerRegistration> => {
      const installationId = deps.installationOf(req)
      await deps.access().authorize(req, installationId, 'admin')
      const runners = deps.runners()
      const parsed = AppRunnerRegistrationRequestSchema.safeParse(await req.json())
      if (!parsed.success) throw new HttpError(400, `body inválido: ${String(parsed.error)}`)
      try {
        const registration = await runners.register(installationId, parsed.data.url)
        return { installation_id: installationId, ...registration }
      } catch (error) {
        if (error instanceof RunnerRejectedError) throw new HttpError(422, error.message)
        if (error instanceof SecretsUnavailableError) throw new HttpError(503, error.message)
        throw error
      }
    },
    { public: true },
  )

  router.post(
    `${PATH}/token`,
    async (req): Promise<AppRunnerToken> => {
      const installationId = deps.installationOf(req)
      const runners = deps.runners()
      try {
        return await runners.issueToken(installationId, {
          timestamp: req.header(RUNNER_TOKEN_TIMESTAMP_HEADER),
          signature: req.header(RUNNER_TOKEN_SIGNATURE_HEADER),
          nonce: req.header(RUNNER_TOKEN_NONCE_HEADER),
          body: await req.body(),
        })
      } catch (error) {
        if (error instanceof TokenRequestRefusedError) throw new HttpError(401, error.message)
        if (error instanceof TokenRateLimitedError) {
          throw new HttpError(429, error.message, 'rate_limited')
        }
        if (error instanceof TokenUnavailableError) throw new HttpError(503, error.message)
        if (error instanceof TokenNotIssuedError) throw new HttpError(502, error.message)
        throw error
      }
    },
    { public: true },
  )

  router.delete(
    PATH,
    async (req): Promise<AppRunnerRemoval> => {
      const installationId = deps.installationOf(req)
      await deps.access().authorize(req, installationId, 'admin')
      if (!deps.runners().unregister(installationId)) {
        throw new HttpError(404, `la instalación ${installationId} no tiene runner propio`)
      }
      return { installation_id: installationId, removed: true }
    },
    { public: true },
  )
}
