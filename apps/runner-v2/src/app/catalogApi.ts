/**
 * La API para probar el flujo de un ámbito sin correr nada (`packages/shared/src/appEvents.ts` es
 * su contrato, T180 B5), bajo `/api/app/installations/:installation/scopes/:kind/:id/…`:
 *
 *   GET  …/events/types                el catálogo de eventos de la fuente
 *   GET  …/events/types/:type          uno
 *   GET  …/events/types/:type/samples  sus muestras en la instalación
 *   GET  …/catalog/actions             las acciones con su `input` en JSON Schema
 *   POST …/dry-run                     un evento (o una muestra) contra la fuente o un borrador
 *   POST …/replay                      los eventos guardados del ámbito, contra la fuente o un
 *                                      borrador (`since` default hace 7 días, `limit` ≤ 1000)
 *
 * Todo pide `read` (`AppAccess.authorize`): nada escribe. Un ámbito sin flujo, 404; un borrador
 * que no pasa, 422 con sus `BlockProblem` (como `…/validate`). Se monta ANTES que `blocksApi`:
 * `…/events/types` también calzaría con `…/:blockKind/:blockId`.
 */
import {
  type ActionCatalog,
  DryRunRequestSchema,
  type DryRunResult,
  type EventSampleList,
  type EventTypeInfo,
  type EventTypeList,
  ReplayRequestSchema,
  type ReplayResult,
} from '@ia-flow/shared'
import { type ApiRequest, type ApiRouter, HttpError } from '../http/ApiRouter.js'
import type { AccessNeed } from './AppAccess.js'
import type { ScopeKey } from './AppScope.js'
import { blockRoute } from './blocksApi.js'
import type { ScopeCatalog } from './ScopeCatalog.js'

/** Lo que la API usa de `ScopeCatalog`. */
export type ScopeCatalogApi = Pick<
  ScopeCatalog,
  'eventTypes' | 'eventType' | 'sampleList' | 'actions' | 'dryRun' | 'replay'
>

export interface CatalogApiDeps {
  /** El catálogo de este runner; sin la App (o sin bloques), 404. */
  catalog: () => ScopeCatalogApi
  /** El ámbito de la ruta, después de `AppAccess.authorize` con `need`. */
  scope: (req: ApiRequest, need: AccessNeed) => Promise<ScopeKey>
}

const SCOPE = '/api/app/installations/:installation/scopes/:kind/:id'
const PUBLIC = { public: true }

const typeOf = (req: ApiRequest) => req.params.type as string

export function catalogApi(router: ApiRouter, deps: CatalogApiDeps): void {
  const { scope, catalog } = deps

  const route = blockRoute

  router.get(
    `${SCOPE}/events/types`,
    route(async (req): Promise<EventTypeList> => catalog().eventTypes(await scope(req, 'read'))),
    PUBLIC,
  )

  router.get(
    `${SCOPE}/events/types/:type`,
    route(
      async (req): Promise<EventTypeInfo> =>
        catalog().eventType(await scope(req, 'read'), typeOf(req)),
    ),
    PUBLIC,
  )

  router.get(
    `${SCOPE}/events/types/:type/samples`,
    route(
      async (req): Promise<EventSampleList> =>
        catalog().sampleList(await scope(req, 'read'), typeOf(req)),
    ),
    PUBLIC,
  )

  router.get(
    `${SCOPE}/catalog/actions`,
    route(async (req): Promise<ActionCatalog> => catalog().actions(await scope(req, 'read'))),
    PUBLIC,
  )

  router.post(
    `${SCOPE}/dry-run`,
    route(async (req): Promise<DryRunResult> => {
      const key = await scope(req, 'read')
      const parsed = DryRunRequestSchema.safeParse(await req.json())
      if (!parsed.success) throw new HttpError(400, `body inválido: ${String(parsed.error)}`)
      return catalog().dryRun(key, parsed.data)
    }),
    PUBLIC,
  )

  router.post(
    `${SCOPE}/replay`,
    route(async (req): Promise<ReplayResult> => {
      const key = await scope(req, 'read')
      const parsed = ReplayRequestSchema.safeParse(await req.json())
      if (!parsed.success) throw new HttpError(400, `body inválido: ${String(parsed.error)}`)
      return catalog().replay(key, parsed.data)
    }),
    PUBLIC,
  )
}
