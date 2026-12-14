/**
 * Registra las actions que declaran `runner.yaml` (globales), cada `project.yaml` (del proyecto) y
 * cada plantilla de la App (`templates/<nombre>/actions/`), respetando la jerarquía. Una fuente de
 * proyecto ve primero las suyas, después las de su plantilla (si se sembró de una) y después las
 * globales; la global, sólo las globales. Un id repetido dentro del mismo scope rompe el arranque.
 * El código nunca va al store de definiciones: un proyecto de la App nombra sus actions, y las
 * trae su plantilla.
 */
import { pathToFileURL } from 'node:url'
import type { Action } from '@ia-flow/agent-engine'
import type { ActionProvider, ActionRequest, Catalogs } from '@ia-flow/agent-engine-definitions'
import type { ProjectConfig } from '../config/RunnerConfig.js'
import type {
  ActionDefinition,
  Definition,
  MapperDefinition,
  RunnerServices,
} from './defineAction.js'

/** El id de la fuente global (la raíz de `.config`). */
export const GLOBAL_SOURCE = 'runner'

/** La clave en `registered` de las actions de una plantilla. */
export const templateScope = (name: string): string => `template:${name}`

interface Scope {
  actions: Map<string, { definition: ActionDefinition; file: string }>
  mappers: Map<string, { definition: MapperDefinition; file: string }>
}

export interface LoadedActions {
  catalogs: Pick<Catalogs, 'actions' | 'mappers'>
  /** Qué registró cada scope: `runner` y el id de cada proyecto. */
  registered: Record<string, string[]>
  /**
   * Una action del catálogo de un proyecto, armada con OTROS servicios: así corre con la identidad
   * de una persona (`actingAs`) y no con la del runner. Para lo que no pasa por un agente ni una
   * pipeline: las acciones de la bandeja. Tira si la action no existe o arma más de una.
   */
  instantiate(name: string, sourceId: string, services: RunnerServices): Action
}

function isDefinition(value: unknown): value is Definition {
  const kind = (value as { kind?: unknown } | null)?.kind
  return (
    (kind === 'action' || kind === 'mapper') && typeof (value as { id?: unknown }).id === 'string'
  )
}

/** Suma las definiciones de `file` a un scope. Un id repetido rompe el arranque. */
function register(scope: Scope, definitions: Definition[], file: string): void {
  for (const definition of definitions) {
    const registry = (definition.kind === 'action' ? scope.actions : scope.mappers) as Map<
      string,
      { definition: Definition; file: string }
    >
    const existing = registry.get(definition.id)
    if (existing) {
      throw new Error(`${file}: "${definition.id}" ya está definida en ${existing.file}`)
    }
    registry.set(definition.id, { definition, file })
  }
}

/** Los módulos de un scope (ya resueltos por `RunnerConfig`: archivos, directorios o globs),
 *  sobre las definiciones que ya trae (`builtin`). */
async function loadScope(files: string[], builtin: Definition[] = []): Promise<Scope> {
  const scope: Scope = { actions: new Map(), mappers: new Map() }
  register(scope, builtin, 'el runner (src/actions/builtin)')
  for (const file of files) {
    const exported = ((await import(pathToFileURL(file).href)) as { default?: unknown }).default
    const definitions = [exported].flat()
    if (definitions.length === 0 || !definitions.every(isDefinition)) {
      throw new Error(
        `${file}: tiene que exportar por default una definición (defineAction/defineMapper) o una lista`,
      )
    }
    register(scope, definitions, file)
  }
  return scope
}

/** Los servicios con que se arma una action para la fuente de `project` (la global: ninguno). */
export type ServicesOf = (project: ProjectConfig | undefined) => RunnerServices

export async function loadActions(
  globalFiles: string[],
  /** Los proyectos de ahora (en vivo). Los que están al cargar traen sus actions propias; uno que
   *  entra después, sin scope propio, usa las globales. */
  projects: () => ProjectConfig[],
  /** Los mismos para todas, o según el proyecto de la fuente que la pide: uno de una instalación
   *  de la App actúa con el GitHub de SU instalación (`github/InstallationClients.ts`). */
  services: RunnerServices | ServicesOf,
  /** Las del runner (`BUILTIN_ACTIONS`): entran al scope global antes que las de la config. */
  builtin: Definition[] = [],
  /** Las plantillas de la App: nombre → los módulos de sus actions. */
  templates: Record<string, string[]> = {},
): Promise<LoadedActions> {
  const global = await loadScope(globalFiles, builtin)
  const own = new Map<string, Scope>()
  for (const project of projects()) own.set(project.id, await loadScope(project.actions))
  const ofTemplate = new Map<string, Scope>()
  for (const [name, files] of Object.entries(templates)) {
    ofTemplate.set(name, await loadScope(files))
  }

  const create = (
    name: string,
    request: ActionRequest,
    withServices: RunnerServices,
  ): Action | Action[] => {
    const project = projects().find((candidate) => candidate.id === request.sourceId)
    const found =
      (project && own.get(project.id)?.actions.get(name)) ??
      (project?.template !== undefined
        ? ofTemplate.get(project.template)?.actions.get(name)
        : undefined) ??
      global.actions.get(name)
    if (!found) {
      throw new Error(`la action "${name}" no está en ${request.sourceId} ni entre las globales`)
    }
    const made = found.definition.create({
      sourceId: request.sourceId,
      ...(request.agentId ? { agentId: request.agentId } : {}),
      options: request.options,
      ...(project ? { project } : {}),
      projects,
      services: withServices,
    })
    // Con qué se armó: un host remoto rearma así las tools de workspace sobre su worktree.
    for (const action of [made].flat()) {
      action.origin ??= { action: name, options: request.options }
    }
    return made
  }
  const servicesOf: ServicesOf = typeof services === 'function' ? services : () => services
  const provider =
    (name: string): ActionProvider =>
    (request: ActionRequest): Action | Action[] =>
      create(
        name,
        request,
        servicesOf(projects().find((candidate) => candidate.id === request.sourceId)),
      )

  const names = new Set([
    ...global.actions.keys(),
    ...[...own.values(), ...ofTemplate.values()].flatMap((scope) => [...scope.actions.keys()]),
  ])
  const mappers: Record<string, (err: Error) => unknown> = {}
  for (const scope of [global, ...own.values(), ...ofTemplate.values()]) {
    for (const [id, { definition, file }] of scope.mappers) {
      if (id in mappers)
        throw new Error(`${file}: el mapper "${id}" ya está definido en otro scope`)
      mappers[id] = definition.map
    }
  }

  return {
    catalogs: {
      actions: Object.fromEntries([...names].map((name) => [name, provider(name)])),
      mappers,
    },
    instantiate: (name, sourceId, withServices) => {
      const made = create(name, { sourceId, options: {} }, withServices)
      if (Array.isArray(made)) {
        throw new Error(`"${name}" arma varias actions: no se puede pedir una sola`)
      }
      return made
    },
    registered: {
      [GLOBAL_SOURCE]: [...global.actions.keys(), ...global.mappers.keys()].sort(),
      ...Object.fromEntries(
        [...own].map(([id, scope]) => [
          id,
          [...scope.actions.keys(), ...scope.mappers.keys()].sort(),
        ]),
      ),
      ...Object.fromEntries(
        [...ofTemplate].map(([name, scope]) => [
          templateScope(name),
          [...scope.actions.keys(), ...scope.mappers.keys()].sort(),
        ]),
      ),
    },
  }
}
