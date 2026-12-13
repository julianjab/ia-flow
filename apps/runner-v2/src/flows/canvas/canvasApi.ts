/**
 * `/api/app/installations/:installation/{events,canvas,catalog}`: el lienzo de eventos desde la
 * página de config de la GitHub App. Entra quien administra la instalación del runner (su login
 * de GitHub en `x-github-token`, como `appFlowsApi.ts`). En F1 el lienzo es del runner: otra
 * instalación responde 404.
 *
 * Una pipeline se valida antes de guardarse (que el engine la pueda armar con las acciones del
 * runner); activada, corre en caliente por la fuente `canvas`.
 */

import type { EventSample } from '@ia-flow/agent-engine-datasource-sqlite'
import {
  type CanvasChain,
  type CanvasEventsResponse,
  type CanvasPipeline,
  type CanvasPipelineInput,
  CanvasPipelineInputSchema,
  type CanvasPipelinesResponse,
  type CanvasSettings,
  CanvasSettingsSchema,
  type CatalogAction,
  type CatalogActionsResponse,
  type CompositeAction,
  type EventLogEntry,
  type EventSamplesResponse,
  type EventSchema,
  type EventSchemaVersion,
  type EventTypesResponse,
  type SavedCondition,
} from '@ia-flow/shared'
import { type EmittedType, eventSchema, eventTypes } from '../../events/eventTypes.js'
import type { HookSources } from '../../events/hooks/HookSources.js'
import { type ApiRequest, type ApiRouter, HttpError } from '../../http/ApiRouter.js'
import { github, installationId, userToken } from '../appFlowsApi.js'
import { type DevFlowRoutes, registerDevFlowRoutes } from '../devFlow/devFlowApi.js'
import type { GithubAppAccess } from '../GithubAppAccess.js'
import type { CanvasStore } from './CanvasStore.js'
import { canvasEvents } from './canvasEvents.js'
import { canvasIssues } from './canvasIssues.js'
import { registerCompositeRoutes } from './compositesApi.js'
import { registerConditionRoutes } from './conditionsApi.js'
import { registerHookSourceRoutes } from './hookSourcesApi.js'

const PUBLIC = { public: true }
/** Cuántos eventos devuelve el explorador, y cuántos del tipo revisa para encontrarlos. */
const EVENTS = 30
const EVENTS_MAX = 100
const SCAN = 300

export interface CanvasApiOptions {
  /** El interruptor por repo del flujo de desarrollo (T69), con el mismo control de admin. */
  devFlow?: Pick<DevFlowRoutes, 'store' | 'access'>
  access: Pick<GithubAppAccess, 'installation' | 'repos'>
  /** La instalación de la App con la que corre este runner: la única cuyo lienzo se edita. */
  installation: number
  store: CanvasStore
  samples: { types(): string[]; list(type: string): EventSample[] }
  /** La última versión del esquema inferido de cada tipo. */
  schemas: { latest(type: string): EventSchemaVersion | undefined }
  actions: () => CatalogAction[]
  /** Con qué puede correr un agente del lienzo; el primero es el default. */
  providers?: () => string[]
  /** Las condiciones guardadas de la org: las sembradas con lo editado, y las propias. */
  conditions: () => readonly SavedCondition[]
  /** Las que trae el runner (`not-echo`): se editan, no se borran. */
  seeded: readonly SavedCondition[]
  /** El login del runner (`{{runner.bot}}`), si lo sabe. */
  bot: () => string | undefined
  /** Las pipelines viven en una base `:memory:`: se pierden al relanzar (lo dice el log al
   *  arrancar y la web, como aviso). */
  inMemory: boolean
  /** Lo último que llegó de un tipo de evento (`event_log`), del más nuevo. */
  events: (type: string, limit: number) => EventLogEntry[]
  /** La cadena de un origin (el crudo y lo derivado) y lo que lleva gastado. */
  chain: (originId: string) => CanvasChain
  /** Lo que impide que cargue (vacío si carga), con las condiciones y las compuestas de la org o
   *  con las que quedarían al guardar una condición (`conditions`) o una compuesta (`composites`). */
  problems: (
    pipeline: CanvasPipeline,
    conditions?: readonly SavedCondition[],
    composites?: readonly CompositeAction[],
  ) => string[]
  /** Las fuentes de webhook genérico (`/hooks`), con el mismo control de admin. */
  hooks?: () => HookSources
  log: (line: string) => void
}

/** Los tipos que declaran las pipelines en `emits`, activas o no: se ven antes de emitirse. */
function emittedTypes(pipelines: readonly CanvasPipeline[]): EmittedType[] {
  return pipelines.flatMap((pipeline) =>
    pipeline.emits.map((emit) => ({ type: emit.type, by: pipeline.name, fields: emit.fields })),
  )
}

export function registerCanvasRoutes(router: ApiRouter, options: CanvasApiOptions): void {
  const { store } = options
  const base = '/api/app/installations/:installation'
  if (options.inMemory) {
    options.log(
      '→ aviso: el lienzo vive en memoria (sin engine.executions con bun-sqlite): sus pipelines se pierden al relanzar',
    )
  }

  /** Admin de la instalación de este runner, o nada. */
  const admitted = async (req: ApiRequest) => {
    const id = installationId(req)
    if (id !== options.installation) {
      throw new HttpError(404, 'El lienzo de este runner es de otra instalación')
    }
    const installation = await github(() => options.access.installation(userToken(req), id))
    if (!installation.can_admin) {
      throw new HttpError(403, `Sólo un admin de ${installation.account} edita sus eventos`)
    }
  }

  const checked = async (req: ApiRequest, id?: string): Promise<CanvasPipelineInput> => {
    const parsed = CanvasPipelineInputSchema.safeParse(await req.json())
    if (!parsed.success) throw new HttpError(400, canvasIssues(parsed.error))
    const draft: CanvasPipeline = {
      ...parsed.data,
      id: id ?? 'nueva',
      created_at: '',
      updated_at: '',
    }
    const problems = options.problems(draft)
    if (problems.length) throw new HttpError(422, problems.join(' · '))
    await reposOfInstallation(draft.repos ?? [])
    return parsed.data
  }

  /** Acotar a un repo que la App no ve dejaría la pipeline muda: se dice al guardar. */
  const reposOfInstallation = async (repos: readonly string[]) => {
    if (repos.length === 0) return
    const known = new Set(
      (await github(() => options.access.repos(options.installation))).map((repo) =>
        repo.toLowerCase(),
      ),
    )
    const unknown = repos.filter((repo) => !known.has(repo.toLowerCase()))
    if (unknown.length) {
      throw new HttpError(422, `la App no ve ${unknown.join(', ')} en esta instalación`)
    }
  }

  // Antes que `/canvas/:id`: si no, `conditions` o `actions` se leería como el id de una pipeline.
  registerConditionRoutes(router, {
    base,
    admitted,
    seeded: options.seeded,
    store,
    problems: options.problems,
    bot: options.bot,
  })
  registerCompositeRoutes(router, {
    base,
    admitted,
    store,
    problems: (pipeline, composites) => options.problems(pipeline, undefined, composites),
  })

  router.get(
    `${base}/events/types`,
    async (req): Promise<EventTypesResponse> => {
      await admitted(req)
      const counts = new Map(
        options.samples.types().map((type) => [type, options.samples.list(type).length]),
      )
      return { types: eventTypes(counts, emittedTypes(store.list())) }
    },
    PUBLIC,
  )

  router.get(
    `${base}/events/types/:type/schema`,
    async (req): Promise<EventSchema> => {
      await admitted(req)
      const type = req.params.type as string
      return eventSchema(
        type,
        options.samples.list(type).map((sample) => sample.payload),
        options.schemas.latest(type),
        emittedTypes(store.list()),
      )
    },
    PUBLIC,
  )

  router.get(
    `${base}/events/types/:type/samples`,
    async (req): Promise<EventSamplesResponse> => {
      await admitted(req)
      const samples = options.samples.list(req.params.type as string)
      return {
        samples: samples.map(({ eventId, recordedAt, payload }) => ({
          eventId,
          recordedAt,
          payload,
        })),
      }
    },
    PUBLIC,
  )

  router.get(
    `${base}/catalog/actions`,
    async (req): Promise<CatalogActionsResponse> => {
      await admitted(req)
      return {
        actions: options.actions(),
        providers: options.providers?.() ?? [],
        repos: await github(() => options.access.repos(options.installation)),
      }
    },
    PUBLIC,
  )

  // Los ajustes de la org (sus topes): el engine los lee en cada despacho, sin recargar.
  router.get(
    `${base}/canvas/settings`,
    async (req): Promise<CanvasSettings> => {
      await admitted(req)
      return store.settings()
    },
    PUBLIC,
  )

  router.post(
    `${base}/canvas/settings`,
    async (req): Promise<CanvasSettings> => {
      await admitted(req)
      const parsed = CanvasSettingsSchema.safeParse(await req.json())
      if (!parsed.success) throw new HttpError(400, canvasIssues(parsed.error))
      const saved = store.saveSettings(parsed.data)
      options.log(`lienzo: topes de la org ${JSON.stringify(saved.limits)}`)
      return saved
    },
    PUBLIC,
  )

  // El linaje: la cadena entera de un origin, para «Lo que llegó».
  router.get(
    `${base}/canvas/chains/:origin`,
    async (req): Promise<CanvasChain> => {
      await admitted(req)
      return options.chain(req.params.origin as string)
    },
    PUBLIC,
  )

  router.get(
    `${base}/canvas`,
    async (req): Promise<CanvasPipelinesResponse> => {
      await admitted(req)
      return { pipelines: store.list(), in_memory: options.inMemory }
    },
    PUBLIC,
  )

  // El explorador de una pipeline: lo que llegó de su tipo y qué decidió el engine sobre ella.
  router.get(
    `${base}/canvas/:id/events`,
    async (req): Promise<CanvasEventsResponse> => {
      await admitted(req)
      const pipeline = store.get(req.params.id as string)
      if (!pipeline) throw new HttpError(404, 'Esa pipeline no existe')
      const limit = Math.min(Math.max(Number(req.query.get('limit')) || EVENTS, 1), EVENTS_MAX)
      const bot = options.bot()
      const context = { runner: bot ? { bot } : {} }
      const entries = options.events(pipeline.on, SCAN)
      return { events: canvasEvents(entries, pipeline, options.conditions(), context, limit) }
    },
    PUBLIC,
  )

  router.post(
    `${base}/canvas`,
    async (req): Promise<CanvasPipeline> => {
      await admitted(req)
      const saved = store.create(await checked(req))
      options.log(`lienzo «${saved.name}» creado${saved.enabled ? ' y activo' : ''}`)
      return saved
    },
    PUBLIC,
  )

  // Después de `/canvas/settings`: el router toma la primera ruta que calza.
  router.post(
    `${base}/canvas/:id`,
    async (req): Promise<CanvasPipeline> => {
      await admitted(req)
      const id = req.params.id as string
      if (!store.get(id)) throw new HttpError(404, 'Esa pipeline no existe')
      const saved = store.update(id, await checked(req, id))
      if (!saved) throw new HttpError(404, 'Esa pipeline no existe')
      options.log(`lienzo «${saved.name}» guardado${saved.enabled ? ' (activo)' : ' (apagado)'}`)
      return saved
    },
    PUBLIC,
  )

  router.delete(
    `${base}/canvas/:id`,
    async (req) => {
      await admitted(req)
      if (!store.remove(req.params.id as string)) throw new HttpError(404, 'Esa pipeline no existe')
      return { ok: true }
    },
    PUBLIC,
  )

  if (options.devFlow) {
    registerDevFlowRoutes(router, {
      ...options.devFlow,
      base,
      installation: options.installation,
      admitted,
      log: options.log,
    })
  }

  if (options.hooks) {
    registerHookSourceRoutes(router, {
      base,
      installation: options.installation,
      admitted,
      sources: options.hooks,
      log: options.log,
    })
  }
}
