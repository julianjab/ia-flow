/**
 * Probar el flujo de un ámbito sin correr nada (T180 B5): su catálogo de eventos (la proyección
 * del `EventCatalog` que valida sus `when`, `eventTypes.ts`), las muestras de la instalación
 * (`EventSamples`), las acciones que puede nombrar (`actionCatalog.ts`) y un evento en seco contra
 * la fuente guardada o un borrador (`dryRun.ts`), y los eventos guardados del ámbito otra vez
 * (`scopeReplay.ts`, T180 B6). Lee; no escribe nada. La API es `catalogApi.ts`.
 */
import {
  type Catalogs,
  EventCatalog,
  type SourceDocs,
  sourceEventCatalog,
} from '@ia-flow/agent-engine-definitions'
import type {
  ActionCatalog,
  DryRunRequest,
  DryRunResult,
  EventSampleList,
  EventTypeInfo,
  EventTypeList,
  ReplayRequest,
  ReplayResult,
} from '@ia-flow/shared'
import { REPLAY_MAX_EVENTS } from '@ia-flow/shared'
import type { AppScopeStore, ScopeKey } from './AppScope.js'
import { sourceIdOf } from './AppScope.js'
import { actionInfos } from './actionCatalog.js'
import type { DocChange } from './blockDocs.js'
import { dryRun } from './dryRun.js'
import { type EventSamples, redactSample, type StoredSample, visibleTo } from './EventSamples.js'
import { type EventTypeContext, eventTypeInfo, eventTypeInfos } from './eventTypes.js'
import { BlockError, type ScopeBlocks } from './ScopeBlocks.js'
import { replayScope, type ScopeEvents } from './scopeReplay.js'

export interface ScopeCatalogOptions {
  /** Los documentos de la fuente de un ámbito (404 sin flujo; 422 si el borrador no pasa). */
  blocks: Pick<ScopeBlocks, 'docs'>
  /** Los del runner: con lo que se arma cada fuente (y su catálogo de eventos). */
  catalogs: Catalogs
  /** La plantilla de cada ámbito. */
  scopes: Pick<AppScopeStore, 'get'>
  /** Las acciones que ve una fuente sembrada de `template`: las globales y las de la plantilla. */
  actionNames: (template: string) => string[]
  /** Sin esto, no hay muestras (ni dry-run con `sample`). */
  samples?: EventSamples
  /** Si la instalación está en «pausar todo». */
  paused?: (installationId: number) => boolean
  /** Los eventos guardados de cada fuente (el replay); sin esto, el replay no encuentra ninguno. */
  events?: ScopeEvents
  /** El reloj (el `since` por default del replay). */
  now?: () => number
}

const WEEK_MS = 7 * 86_400_000
const REPLAY_DEFAULT_LIMIT = 200
const NO_EVENTS: ScopeEvents = { stored: () => ({ events: [], withoutPayload: 0 }) }

const NO_SAMPLES: EventSamples = { record: () => {}, list: () => [], counts: () => ({}) }

const sampleOut = (sample: StoredSample) => ({
  type: sample.type,
  recorded_at: sample.recordedAt,
  payload: sample.payload,
})

/**
 * Los repos que ve quien pide (`owner/repo` en minúsculas, `AppAccess.visibleRepos`): con ellos,
 * las muestras, sus cuentas, los `seen_fields` y el dry-run con `sample` sólo usan las de esos
 * repos; sin ellos (el operador), todas.
 */
export type VisibleRepos = ReadonlySet<string> | undefined

export class ScopeCatalog {
  private readonly samples: EventSamples

  constructor(private readonly opts: ScopeCatalogOptions) {
    this.samples = opts.samples ?? NO_SAMPLES
  }

  /** `GET …/events/types`. */
  eventTypes(key: ScopeKey, repos?: VisibleRepos): EventTypeList {
    const docs = this.opts.blocks.docs(key)
    return {
      source_id: sourceIdOf(key),
      types: eventTypeInfos(this.catalogOf(docs), this.context(key, docs, repos)),
    }
  }

  /** `GET …/events/types/:type`; 404 si el catálogo no lo tiene. */
  eventType(key: ScopeKey, type: string, repos?: VisibleRepos): EventTypeInfo {
    const docs = this.opts.blocks.docs(key)
    const info = eventTypeInfo(this.catalogOf(docs), type, this.context(key, docs, repos))
    if (!info) throw new BlockError(404, `${sourceIdOf(key)}: no hay un evento "${type}"`)
    return info
  }

  /** `GET …/events/types/:type/samples`, de la más nueva a la más vieja. */
  sampleList(key: ScopeKey, type: string, repos?: VisibleRepos): EventSampleList {
    this.eventType(key, type, repos)
    return { type, samples: this.visibleSamples(key, type, repos).map(sampleOut) }
  }

  /** `GET …/catalog/actions`. */
  actions(key: ScopeKey): ActionCatalog {
    this.opts.blocks.docs(key)
    const template = this.opts.scopes.get(key)?.template ?? ''
    return {
      actions: actionInfos(
        this.opts.catalogs.actions,
        this.opts.actionNames(template),
        sourceIdOf(key),
      ),
    }
  }

  /** `POST …/dry-run`. */
  async dryRun(key: ScopeKey, request: DryRunRequest, repos?: VisibleRepos): Promise<DryRunResult> {
    const changes = request.draft?.changes as DocChange[] | undefined
    const docs = this.opts.blocks.docs(key, changes)
    const event = 'event' in request ? request.event : this.sampleEvent(key, request.sample, repos)
    return {
      against: changes ? 'draft' : 'saved',
      event,
      paused: this.opts.paused?.(key.installationId) ?? false,
      decisions: await dryRun(docs, this.opts.catalogs, event),
    }
  }

  /** `POST …/replay`: los eventos guardados del ámbito, contra la fuente o un borrador. El
   *  borrador se arma primero: si no pasa, 422 sin leer nada. */
  async replay(key: ScopeKey, request: ReplayRequest): Promise<ReplayResult> {
    const saved = this.opts.blocks.docs(key)
    const changes = request.draft?.changes as DocChange[] | undefined
    const draft = changes ? this.opts.blocks.docs(key, changes) : undefined
    const now = this.opts.now ?? Date.now
    const since = request.since
      ? new Date(request.since).toISOString()
      : new Date(now() - WEEK_MS).toISOString()
    const limit = Math.min(request.limit ?? REPLAY_DEFAULT_LIMIT, REPLAY_MAX_EVENTS)
    const { events, withoutPayload } = (this.opts.events ?? NO_EVENTS).stored(sourceIdOf(key), {
      since,
      limit,
    })
    const replayed = await replayScope({
      saved,
      ...(draft ? { draft } : {}),
      catalogs: this.opts.catalogs,
      events,
    })
    const changed = replayed.filter((event) => event.changed).length
    return {
      against: draft ? 'draft' : 'saved',
      since,
      paused: this.opts.paused?.(key.installationId) ?? false,
      summary: {
        events: replayed.length,
        changed,
        unchanged: replayed.length - changed,
        skipped: withoutPayload,
      },
      events: replayed,
    }
  }

  /** Las muestras de un tipo que ve quien pide, recortadas (también las guardadas sin recortar). */
  private visibleSamples(key: ScopeKey, type: string, repos: VisibleRepos): StoredSample[] {
    return this.samples
      .list(key.installationId, type)
      .filter((sample) => visibleTo(sample.payload, repos))
      .map((sample) => ({ ...sample, payload: redactSample(sample.payload) }))
  }

  /** Cuántas ve de cada tipo: sin `repos`, las de la tabla; con ellos, contando las visibles. */
  private visibleCounts(key: ScopeKey, repos: VisibleRepos): Record<string, number> {
    const all = this.samples.counts(key.installationId)
    if (!repos) return all
    return Object.fromEntries(
      Object.keys(all).map((type) => [type, this.visibleSamples(key, type, repos).length]),
    )
  }

  /** Una muestra que quien pide no ve es, para él, una que no existe: 404. */
  private sampleEvent(key: ScopeKey, sample: { type: string; index: number }, repos: VisibleRepos) {
    const found = this.visibleSamples(key, sample.type, repos)[sample.index]
    if (!found) {
      throw new BlockError(
        404,
        `la instalación ${key.installationId} no tiene la muestra ${sample.index} de "${sample.type}"`,
      )
    }
    return { type: found.type, payload: found.payload }
  }

  /** El mismo catálogo que valida los `when` de la fuente al armarla. */
  private catalogOf(docs: SourceDocs): EventCatalog {
    return sourceEventCatalog(docs, this.opts.catalogs) ?? new EventCatalog()
  }

  private context(key: ScopeKey, docs: SourceDocs, repos: VisibleRepos): EventTypeContext {
    return {
      sourceEvents: (docs.events ?? []).map(({ doc }) => doc),
      counts: this.visibleCounts(key, repos),
      samples: (type) => this.visibleSamples(key, type, repos).map((s) => s.payload),
    }
  }
}
