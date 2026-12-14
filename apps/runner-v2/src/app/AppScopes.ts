/**
 * La fachada de la App sobre el runner: prender o apagar el flujo en un ámbito (un repo o un
 * Project v2 de una instalación) sin reiniciar. Prender guarda el ámbito, siembra su fuente desde
 * la plantilla (si todavía no existe), registra su proyecto sintético y le suma la fuente al
 * engine; apagar lo deshace. Lo usa la API de la App (B2c).
 */
import type { DefinitionWriter } from '@ia-flow/agent-engine-datasource-sqlite'
import {
  type Catalogs,
  DefinitionPipelineSource,
  type DefinitionSource,
} from '@ia-flow/agent-engine-definitions'
import { createLogger } from '@ia-flow/telemetry'
import type { ProjectRegistry } from '../config/ProjectRegistry.js'
import type { ProjectTemplate } from '../config/RunnerConfig.js'
import { withScope } from '../engine/withScope.js'
import {
  type AppScope,
  type AppScopeStore,
  repoKey,
  type ScopeBoard,
  type ScopeKey,
  sourceIdOf,
} from './AppScope.js'
import { scopeProject, separatedRepos } from './scopeProject.js'
import { seedScope } from './seedScope.js'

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
  now?: () => Date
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

  constructor(private readonly opts: AppScopesOptions) {
    this.templates = new Map(opts.templates.map((template) => [template.name, template]))
    this.now = opts.now ?? (() => new Date())
  }

  /** Los ámbitos prendidos de una instalación. */
  list(installationId: number): AppScope[] {
    return this.opts.store.list(installationId)
  }

  /**
   * Al arrancar: monta cada ámbito guardado. Uno que no monta (su plantilla ya no está en
   * `app.templates`, su fuente quedó inválida) no frena al resto: vuelve como aviso.
   */
  mountAll(): string[] {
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
   * Prende el flujo en un ámbito. La primera vez siembra su fuente desde la plantilla (si no arma,
   * tira y no queda nada); si la fuente ya existe —se prendió antes y se apagó—, la reusa tal como
   * quedó. Prender uno que ya está prendido lo vuelve a montar con lo nuevo (board, repos); sus
   * `vars` sólo entran al sembrar: después son parte de la fuente, y se editan ahí.
   */
  enable(request: EnableRequest): AppScope {
    const template = this.templateOf(request.template)
    const scope = this.scopeOf(request)
    const sourceId = sourceIdOf(scope)
    if (this.opts.store.get(scope)) this.unmount(sourceId)
    const others = this.opts.store.list().filter((other) => sourceIdOf(other) !== sourceId)
    // El proyecto entra antes de sembrar: armar la fuente pide sus actions, y las de la plantilla
    // se resuelven por el proyecto de la fuente (`actions/loader.ts`).
    this.opts.registry.add(
      scopeProject(scope, template, separatedRepos([...others, scope], scope.installationId)),
    )
    let source: DefinitionPipelineSource
    try {
      if (!this.opts.definitions.sources().includes(sourceId)) {
        seedScope({
          sourceId,
          template,
          vars: scope.vars,
          catalogs: this.opts.catalogs,
          writer: this.opts.definitions,
        })
      }
      source = this.sourceOf(sourceId)
    } catch (error) {
      this.opts.registry.remove(sourceId)
      this.opts.store.remove(scope)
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
   * organización, no con la plantilla. `false` si no estaba prendido.
   */
  disable(key: ScopeKey): boolean {
    const scope = this.opts.store.get(key)
    if (!scope) return false
    this.unmount(sourceIdOf(scope))
    this.opts.store.remove(scope)
    if (scope.kind === 'repo') this.remountProjectsWith(scope)
    return true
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

  /** Su proyecto al registro y su fuente (la de la base) al engine. */
  private mount(scope: AppScope, excluded: ReadonlySet<string>): void {
    const sourceId = sourceIdOf(scope)
    this.opts.registry.add(scopeProject(scope, this.templateOf(scope.template), excluded))
    try {
      this.opts.sources.add(sourceId, this.sourceOf(sourceId))
    } catch (error) {
      this.opts.registry.remove(sourceId)
      throw error
    }
  }

  /** La fuente de un ámbito como la lee el engine: la de la base, con `scope.projectId`. */
  private sourceOf(sourceId: string): DefinitionPipelineSource {
    return new DefinitionPipelineSource(
      withScope(this.opts.definitions.source(sourceId), { projectId: sourceId }),
      this.opts.catalogs,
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
