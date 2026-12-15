/**
 * La fachada de la App sobre el runner: prender o apagar el flujo en un ámbito (un repo o un
 * Project v2 de una instalación) sin reiniciar. Prender guarda el ámbito, siembra su fuente desde
 * la plantilla (si todavía no tiene definiciones) —o, si es un repo de un Project con flujo, desde
 * una copia de la fuente del Project: lo separa—, registra su proyecto sintético y le suma la
 * fuente al engine; apagar lo deshace. También «pausar todo» una instalación. Lo usa la API de la
 * App (`appApi.ts`).
 */

import type { Pipeline } from '@ia-flow/agent-engine'
import type { DefinitionWriter } from '@ia-flow/agent-engine-datasource-sqlite'
import type {
  Catalogs,
  DefinitionPipelineSource,
  DefinitionSource,
} from '@ia-flow/agent-engine-definitions'
import { createLogger } from '@ia-flow/telemetry'
import type { ProjectRegistry } from '../config/ProjectRegistry.js'
import type { ProjectConfig, ProjectTemplate } from '../config/RunnerConfig.js'
import { withScope } from '../engine/withScope.js'
import {
  type AppScope,
  type AppScopeStore,
  repoKey,
  type ScopeBoard,
  type ScopeKey,
  type ScopeKind,
  sourceIdOf,
} from './AppScope.js'
import { ScopePipelineSource } from './ScopePipelineSource.js'
import { withoutForgedEmits } from './scopeEmits.js'
import { scopeProject, separatedRepos } from './scopeProject.js'
import { buildScope, rescoped, templateDocs, writeScope } from './seedScope.js'

/** Las definiciones de los ámbitos: leerlas como fuente, saber cuáles existen y sembrarlas. */
export interface ScopeDefinitions extends Pick<DefinitionWriter, 'replaceAll' | 'sources'> {
  source(sourceId: string): DefinitionSource
}

/** Las fuentes que ve el engine (el getter de `mountEngine`): sumar o sacar una. */
export interface MountedSources {
  add(id: string, source: DefinitionPipelineSource): void
  remove(id: string): void
}

export interface AppScopesOptions {
  store: AppScopeStore
  definitions: ScopeDefinitions
  templates: ProjectTemplate[]
  /** Los del runner: con lo que se valida al sembrar y se arma cada fuente. */
  catalogs: Catalogs
  registry: ProjectRegistry
  sources: MountedSources
  /** Lo que `boot.ts` valida al arrancar y el `SourceBuilder` no: la config de cada provider y las
   *  `taskActions` del proyecto. Tira si no pasa; se corre antes de escribir o montar nada. */
  validate?: (pipelines: Pipeline[], project: ProjectConfig) => void
  now?: () => Date
}

/** Cómo apagar un ámbito. `archive`: sus definiciones pasan a un archivo y la fuente queda vacía
 *  («Volver al proyecto»); sin esto, quedan como están, para volver a prenderlo con sus ediciones. */
export interface DisableOptions {
  archive?: boolean
}

/** Las definiciones de un ámbito que se archivaron al volver al proyecto. Nunca se montan. */
export interface ScopeArchive {
  /** La fuente del archivo: `archived:<fuente del ámbito>:<fecha ISO>`. */
  sourceId: string
  scope: ScopeKey
  archivedAt: string
}

const ARCHIVE_PREFIX = 'archived:'
const SCOPE_SOURCE = /^app-(\d+)-(repo|project)-(.+)$/

/** El ámbito de un archivo, si `sourceId` es uno (`archived:app-<i>-<kind>-<id>:<fecha>`). */
function archiveOf(sourceId: string): ScopeArchive | undefined {
  if (!sourceId.startsWith(ARCHIVE_PREFIX)) return undefined
  const rest = sourceId.slice(ARCHIVE_PREFIX.length)
  const at = rest.indexOf(':')
  const match = SCOPE_SOURCE.exec(rest.slice(0, at))
  if (at < 0 || !match) return undefined
  return {
    sourceId,
    scope: {
      installationId: Number(match[1]),
      kind: match[2] as ScopeKind,
      id: match[3] as string,
    },
    archivedAt: rest.slice(at + 1),
  }
}

/** Lo que pide quien prende un ámbito. Un repo es su propio único repo (los `repos` se ignoran). */
export interface EnableRequest extends ScopeKey {
  template: string
  board: ScopeBoard
  repos?: string[]
  vars?: Record<string, unknown>
}

export class AppScopes {
  readonly log = createLogger('ia-flow-runner-v2.app')
  private readonly templates: Map<string, ProjectTemplate>
  private readonly now: () => Date
  /** Las instalaciones en pausa, en memoria (se leen en cada evento); persisten en el store. */
  private readonly paused = new Set<number>()

  constructor(private readonly opts: AppScopesOptions) {
    this.templates = new Map(opts.templates.map((template) => [template.name, template]))
    this.now = opts.now ?? (() => new Date())
  }

  /** Los ámbitos prendidos de una instalación. */
  list(installationId: number): AppScope[] {
    return this.opts.store.list(installationId)
  }

  /** Las plantillas que se pueden sembrar (`app.templates`), en su orden. */
  templateNames(): string[] {
    return [...this.templates.keys()]
  }

  /**
   * Al arrancar: restaura las pausas y monta cada ámbito guardado. Uno que no monta (su plantilla
   * ya no está en `app.templates`, su fuente quedó inválida) no frena al resto: vuelve como aviso.
   */
  mountAll(): string[] {
    for (const installationId of this.opts.store.pausedInstallations()) {
      this.paused.add(installationId)
    }
    const warnings: string[] = []
    const scopes = this.opts.store.list()
    for (const scope of scopes) {
      try {
        this.mount(scope, separatedRepos(scopes, scope.installationId))
      } catch (error) {
        const message = `ámbito ${sourceIdOf(scope)}: no se montó — ${(error as Error).message}`
        this.log.warn(message)
        warnings.push(message)
      }
    }
    return warnings
  }

  /**
   * Prende el flujo en un ámbito. La primera vez siembra su fuente desde la plantilla; si la
   * fuente ya tiene definiciones —se prendió antes y se apagó—, la reusa tal como quedó. Un repo
   * que está en un Project con flujo de su instalación se **separa** (`t187-ambito`): su fuente
   * arranca como copia de la del Project (con la plantilla del Project; si el repo tenía
   * definiciones de antes, se archivan) y el Project deja de tomarlo. Prender uno que ya está
   * prendido lo vuelve a montar con lo nuevo (board, repos); sus `vars` sólo entran al sembrar.
   *
   * Antes de escribir o montar nada se arma la fuente y se valida (`validate`): si falla, tira y
   * no queda nada nuevo, ni en la base ni en el engine.
   */
  enable(request: EnableRequest): AppScope {
    const scope = this.scopeOf(request)
    const sourceId = sourceIdOf(scope)
    const previous = this.opts.store.get(scope)
    const parent = previous ? undefined : this.projectOf(scope)
    if (parent) scope.template = parent.template
    const template = this.templateOf(scope.template)
    if (previous) this.unmount(sourceId)
    const others = this.opts.store.list().filter((other) => sourceIdOf(other) !== sourceId)
    // El proyecto entra antes de armar: armar la fuente pide sus actions, y las de la plantilla se
    // resuelven por el proyecto de la fuente (`actions/loader.ts`).
    const project = scopeProject(
      scope,
      template,
      separatedRepos([...others, scope], scope.installationId),
    )
    this.opts.registry.add(project)
    let source: DefinitionPipelineSource
    try {
      const docs = this.docsToSeed(scope, template, parent)
      const what = parent ? `la copia de ${sourceIdOf(parent)}` : `la plantilla "${template.name}"`
      const pipelines = docs
        ? buildScope(docs, this.opts.catalogs, what)
        : this.sourceOf(scope).list()
      this.opts.validate?.(pipelines, project)
      if (docs) {
        if (parent && this.hasDefinitions(sourceId)) this.archive(sourceId)
        writeScope(this.opts.definitions, docs)
      }
      source = this.sourceOf(scope)
    } catch (error) {
      this.opts.registry.remove(sourceId)
      if (previous) this.remount(previous)
      throw error
    }
    this.opts.store.save(scope)
    this.opts.sources.add(sourceId, source)
    if (scope.kind === 'repo') this.remountProjectsWith(scope)
    return scope
  }

  /**
   * Apaga el flujo de un ámbito: sale del registro y del engine, y se borra su fila. Sus
   * definiciones quedan en la base a propósito: volver a prenderlo sigue con las ediciones de la
   * organización, no con la plantilla. Con `archive` («Volver al proyecto» de un repo separado),
   * en cambio, se copian a un archivo (`archives`) y la fuente queda vacía: prenderlo de nuevo
   * vuelve a copiar el Project. `false` si no estaba prendido.
   */
  disable(key: ScopeKey, options: DisableOptions = {}): boolean {
    const scope = this.opts.store.get(key)
    if (!scope) return false
    const sourceId = sourceIdOf(scope)
    this.unmount(sourceId)
    this.opts.store.remove(scope)
    if (options.archive && this.hasDefinitions(sourceId)) this.archive(sourceId)
    if (scope.kind === 'repo') this.remountProjectsWith(scope)
    return true
  }

  /** El Project con flujo de la misma instalación que corre el repo de `scope` (o lo correría si
   *  no estuviera separado). `undefined` si `scope` no es un repo o ningún Project lo lista. */
  projectOf(scope: Pick<AppScope, 'installationId' | 'kind' | 'repos'>): AppScope | undefined {
    if (scope.kind !== 'repo') return undefined
    const repos = new Set(scope.repos.map(repoKey))
    return this.opts.store
      .list(scope.installationId)
      .find(
        (candidate) =>
          candidate.kind === 'project' && candidate.repos.some((repo) => repos.has(repoKey(repo))),
      )
  }

  /** Las definiciones archivadas de los ámbitos de una instalación, de la más vieja a la más nueva.
   *  Restaurar una queda para después (no hay endpoint todavía). */
  archives(installationId: number): ScopeArchive[] {
    return this.opts.definitions
      .sources()
      .flatMap((sourceId) => archiveOf(sourceId) ?? [])
      .filter((archive) => archive.scope.installationId === installationId)
      .sort((a, b) => a.archivedAt.localeCompare(b.archivedAt))
  }

  /** «Pausar todo»: mientras está en pausa, ningún evento nuevo despacha las pipelines de sus
   *  ámbitos (`ScopePipelineSource`); lo que ya corre sigue. Persiste. */
  pause(installationId: number, paused: boolean): void {
    this.opts.store.setPaused(installationId, paused)
    if (paused) this.paused.add(installationId)
    else this.paused.delete(installationId)
  }

  isPaused(installationId: number): boolean {
    return this.paused.has(installationId)
  }

  private templateOf(name: string): ProjectTemplate {
    const template = this.templates.get(name)
    if (!template) {
      const known = [...this.templates.keys()].join(', ') || '(ninguna)'
      throw new Error(`la plantilla "${name}" no está en app.templates — hay: ${known}`)
    }
    return template
  }

  private scopeOf(request: EnableRequest): AppScope {
    const { board } = request
    const isRepoBoard = !('number' in board)
    if ((request.kind === 'repo') !== isRepoBoard) {
      throw new Error(
        `un ámbito ${request.kind} lleva el board de ${request.kind === 'repo' ? 'un repo ({ owner, repo })' : 'un Project ({ ownerKind, owner, number })'}`,
      )
    }
    const repos = isRepoBoard ? [`${board.owner}/${board.repo}`] : (request.repos ?? [])
    return {
      installationId: request.installationId,
      kind: request.kind,
      id: String(request.id),
      template: request.template,
      board,
      repos,
      vars: request.vars ?? {},
      createdAt: this.opts.store.get(request)?.createdAt ?? this.now().toISOString(),
    }
  }

  /** Lo que hay que escribir en la fuente de `scope` al prenderlo: la copia de `parent` (separar),
   *  la plantilla (la primera vez), o nada (ya tiene sus definiciones). */
  private docsToSeed(scope: AppScope, template: ProjectTemplate, parent: AppScope | undefined) {
    const sourceId = sourceIdOf(scope)
    if (parent) return rescoped(this.opts.definitions.source(sourceIdOf(parent)).read(), sourceId)
    if (this.hasDefinitions(sourceId)) return undefined
    return templateDocs(sourceId, template, scope.vars)
  }

  /** Si la fuente tiene agentes o pipelines. Una que no se puede leer cuenta como que sí: no se
   *  pisa con la plantilla. */
  private hasDefinitions(sourceId: string): boolean {
    if (!this.opts.definitions.sources().includes(sourceId)) return false
    try {
      const docs = this.opts.definitions.source(sourceId).read()
      return docs.agents.length + docs.pipelines.length > 0
    } catch {
      return true
    }
  }

  /** Copia la fuente a `archived:<sourceId>:<fecha>` y la deja vacía (sube su `rev`). */
  private archive(sourceId: string): void {
    const docs = this.opts.definitions.source(sourceId).read()
    const id = `${ARCHIVE_PREFIX}${sourceId}:${this.now().toISOString()}`
    writeScope(this.opts.definitions, { ...docs, id })
    this.opts.definitions.replaceAll(sourceId, {})
  }

  /** Su proyecto al registro y su fuente (la de la base) al engine. */
  private mount(scope: AppScope, excluded: ReadonlySet<string>): void {
    const sourceId = sourceIdOf(scope)
    this.opts.registry.add(scopeProject(scope, this.templateOf(scope.template), excluded))
    try {
      this.opts.sources.add(sourceId, this.sourceOf(scope))
    } catch (error) {
      this.opts.registry.remove(sourceId)
      throw error
    }
  }

  /** Volver a montar un ámbito que se desmontó para reemplazarlo, si el reemplazo falló. */
  private remount(scope: AppScope): void {
    try {
      this.mount(scope, separatedRepos(this.opts.store.list(), scope.installationId))
    } catch (error) {
      this.log.warn(
        `ámbito ${sourceIdOf(scope)}: no se volvió a montar — ${(error as Error).message}`,
      )
    }
  }

  /** La fuente de un ámbito como la lee el engine: la de la base, con `scope.projectId` y la
   *  pausa de su instalación. */
  private sourceOf(scope: AppScope): DefinitionPipelineSource {
    const sourceId = sourceIdOf(scope)
    return new ScopePipelineSource(
      withScope(withoutForgedEmits(this.opts.definitions.source(sourceId)), {
        projectId: sourceId,
      }),
      this.opts.catalogs,
      scope.installationId,
      (installationId) => this.paused.has(installationId),
    )
  }

  private unmount(sourceId: string): void {
    this.opts.sources.remove(sourceId)
    this.opts.registry.remove(sourceId)
  }

  /** Un repo que se separa (o vuelve) cambia los repos de los Projects de su instalación que lo
   *  listan: se rearma su proyecto (la fuente es la misma). */
  private remountProjectsWith(repoScope: AppScope): void {
    const repos = new Set(repoScope.repos.map(repoKey))
    const scopes = this.opts.store.list(repoScope.installationId)
    const excluded = separatedRepos(scopes, repoScope.installationId)
    for (const scope of scopes) {
      if (scope.kind !== 'project' || !scope.repos.some((repo) => repos.has(repoKey(repo))))
        continue
      const id = sourceIdOf(scope)
      this.opts.registry.remove(id)
      this.opts.registry.add(scopeProject(scope, this.templateOf(scope.template), excluded))
    }
  }
}
