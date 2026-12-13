/**
 * Si unas definiciones cargan en el engine: lo que el schema no ve (una salida sin destino, un
 * agente sin provider, el mismo agente dos veces en una pipeline). Las arma `SourceBuilder` como
 * al arrancar el runner, con los catálogos que se le den.
 */
import { Action } from '@ia-flow/agent-engine'
import {
  type AgentDoc,
  type Catalogs,
  type ConditionsDoc,
  type Located,
  type PipelineDoc,
  SourceBuilder,
  type SourceDoc,
} from '@ia-flow/agent-engine-definitions'
import { z } from 'zod'

export interface Definitions {
  source?: Located<SourceDoc>
  agents: Located<AgentDoc>[]
  pipelines: Located<PipelineDoc>[]
  /** Los archivos de condiciones con nombre del proyecto (`conditions/`), para sus `ref`. */
  conditions?: Located<ConditionsDoc>[]
}

/** Una acción con cualquier nombre que acepta cualquier input: para ver la forma de una config
 *  sin las acciones de un runner. */
class AnyAction extends Action<z.ZodObject> {
  readonly description = 'cualquier acción'
  readonly input = z.looseObject({})
  execute(): undefined {
    return undefined
  }
  override bind(): never {
    return this as never
  }
}

/** Catálogos donde existe toda acción: sólo cuenta la forma (rutas, providers, pasos). */
export const ANY_ACTION_CATALOGS: Catalogs = {
  actions: new Proxy(
    {},
    {
      get: (_, name) => (typeof name === 'string' ? () => new AnyAction({ id: name }) : undefined),
    },
  ),
}

/** El primer error al cargar como la fuente `sourceId`, o `undefined` si cargan. Las acciones de
 *  proyecto se arman con el proyecto de ese id. */
export function loadError(
  definitions: Definitions,
  catalogs: Catalogs,
  sourceId = 'flow',
): string | undefined {
  try {
    new SourceBuilder(catalogs)
      .build({
        id: sourceId,
        source: definitions.source ?? { path: 'project.yaml', doc: {} },
        agents: definitions.agents,
        pipelines: definitions.pipelines,
        ...(definitions.conditions ? { conditions: definitions.conditions } : {}),
      })
      .list()
    return undefined
  } catch (error) {
    return (error as Error).message
  }
}
