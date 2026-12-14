/**
 * El registro del runner propio de una instalación (B7, `packages/shared/src/app.ts`):
 *
 *   PUT    /api/app/installations/:i/runner  { url }  registrar o rotar → la URL y el secreto (una vez)
 *   DELETE /api/app/installations/:i/runner           volver al compartido
 *
 * Sólo un admin de la instalación (o el operador). Quien no la ve: 404; sin `can_admin`: 403; una
 * URL que no se puede llamar, no responde o no declara la instalación: 422, sin guardar nada.
 */
import {
  type AppRunnerRegistration,
  AppRunnerRegistrationRequestSchema,
  type AppRunnerRemoval,
} from '@ia-flow/shared'
import { type ApiRequest, type ApiRouter, HttpError } from '../http/ApiRouter.js'
import type { AppAccess } from './AppAccess.js'
import { type OwnRunners, RunnerRejectedError } from './OwnRunners.js'

export type OwnRunnersApi = Pick<OwnRunners, 'of' | 'register' | 'unregister'>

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
